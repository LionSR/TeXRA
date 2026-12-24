import path from 'node:path';

import { Context, Effect, Schema } from 'effect';

import {
  installedPluginId,
  readInstalledPluginLoad,
  type LoadablePlugin,
} from '@common/plugins/pluginTrust';

import {
  ActivatedSkillsSchema,
  type ActiveSkillSourceScope,
  type SkillDisplayIssue,
  type SkillDisplayItem,
} from '@shared/schemas';
import { Rejected } from '@shared/session/runtimeRequest';
import { readDisabledTools } from '@shared/state/disabledTools';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { AppState, Settings } from '@shared/config/settings';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { ConfigProvider } from '@shared/config/settings';
import { appEnvName } from '@utils/system/appNamespace';
import { homeDirectory } from '@utils/system/platformPaths';

import { issue } from './skillLoader';
import {
  discoverSkillSources,
  type SkillSource,
  type SkillSourceTier,
  type SourcedSkill,
} from './loadSkills';

import { interopHomes, skillTiers, type SkillSourceCall } from './skillSources';
import {
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
} from '@shared/state/stateSettings';

/** The most skills a step lists. */
const SKILL_CATALOG_MAX_SKILLS = 200;

/** One skill in a step's catalog, as the prompt lists it. A step discovers
 *  its catalog; the system text it sends and the names it lists are what
 *  is recorded. */
export interface SkillCatalogEntry {
  readonly name: string;
  readonly text: string;
}

/**
 * The skill sources this process discovers, served by `processLayer` from
 * its `HostSkillOptions` and its plugins. Only data is fixed here: project
 * and interop sources live under the workspace folder, so they are resolved
 * per call from the calling session's workspace, and a desktop with several
 * projects open discovers each run's project skills in that run's own
 * folder. The default, a process given no skill options, discovers none.
 */
export const HostSkillSources = Context.Reference<
  | Pick<
      SkillSourceCall,
      'resourcesPath' | 'projectDataDirName' | 'pluginIds' | 'additionalPaths'
    >
  | undefined
>('@texra-ai/worldline/HostSkillSources', { defaultValue: () => undefined });

interface DisabledSkills {
  readonly names: readonly string[];
  readonly scopes: readonly ActiveSkillSourceScope[];
  /** Whether a plugin, by id, is off for this read: switched off, or not
   *  one a step draws on. Its skills go with it. */
  readonly plugin: (id: string) => boolean;
}

/**
 * The roots one skill read answers for: the workspace whose project skills
 * it finds (the home folder without one), the storage root whose `skills/`
 * holds the user's own, and the configuration that switches skills and
 * sources off.
 */
export type SkillRoots = Pick<
  WorkspaceRoots,
  'workspace' | 'storageRoot' | 'config'
>;

/**
 * Group sources before scanning. Only an inventory needs the disabled
 * folders and their diagnostics. Runs and explicit activations read the
 * enabled folders in the same precedence order.
 * The CLI's `skills list` flags replace the host's custom roots for one call.
 */
const skillSources = Effect.fn('skills.sources')(function* (
  roots: Pick<SkillRoots, 'workspace' | 'storageRoot'>,
  plugins: readonly LoadablePlugin[],
  disabled: DisabledSkills,
  additionalPaths?: readonly string[],
) {
  const host = yield* HostSkillSources;
  // An unresolvable home directory is logged by `homeDirectory`; the
  // `/nonexistent` root then holds no user skills to discover.
  const home = (yield* homeDirectory) ?? '/nonexistent';
  const tiers =
    host === undefined
      ? []
      : skillTiers({
          ...host,
          additionalPaths: additionalPaths ?? host.additionalPaths,
          cwd: roots.workspace,
          home,
          agentHomes: yield* interopHomes(home),
          storageRoot: roots.storageRoot,
          plugins,
        });
  const active: SkillSourceTier[] = [];
  const inactive: SkillSourceTier[] = [];
  for (const tier of tiers) {
    const groups = Object.groupBy(tier.sources, (source) =>
      sourceOff(source, disabled) ? 'off' : 'on',
    );
    if (groups.on) active.push({ ...tier, sources: groups.on });
    if (groups.off) inactive.push({ ...tier, sources: groups.off });
  }
  return { active, inactive };
});

/** The switch of the plugin that ships the source's skills, none for a
 *  core source. */
const pluginIdOf = ({ plugin }: SkillSource): string | undefined =>
  plugin === undefined
    ? undefined
    : plugin.kind === 'tool'
      ? plugin.id
      : installedPluginId(plugin.name);

/** Whether the source is a plugin's that is switched off. */
const pluginOff = (source: SkillSource, disabled: DisabledSkills): boolean => {
  const plugin = pluginIdOf(source);
  return plugin !== undefined && disabled.plugin(plugin);
};

/** Whether the source is switched off: its scope, or its plugin. */
const sourceOff = (source: SkillSource, disabled: DisabledSkills): boolean =>
  disabled.scopes.includes(source.scope) || pluginOff(source, disabled);

const isSkillDisabled = (
  { skill, source }: SourcedSkill,
  disabled: DisabledSkills,
): boolean =>
  disabled.names.includes(skill.name) || sourceOff(source, disabled);

/** The disabled names and scopes of `config`'s workspace. */
const readSkillSwitches = (config: ConfigProvider) => ({
  names: Settings.get(config, DISABLED_SKILLS_SETTING),
  scopes: Settings.get(config, DISABLED_SKILL_SOURCES_SETTING),
});

/**
 * What a host's read discovers for one session's roots as they stand now:
 * the installed plugins that load now, and every switch
 * ({@link readSkillSwitches}, with the tool plugins switched off, read as
 * the tool catalog reads them: an unreadable record fails the listing
 * rather than showing every plugin's skills).
 */
const hostSources = Effect.fn('skills.hostSources')(function* (
  roots: SkillRoots,
  additionalPaths?: readonly string[],
) {
  const off = yield* readDisabledTools(yield* AppState);
  const disabled: DisabledSkills = {
    ...readSkillSwitches(roots.config),
    plugin: (id) => off.has(id),
  };
  const { loadable, withheld } = yield* readInstalledPluginLoad;
  const sources = yield* skillSources(
    roots,
    loadable,
    disabled,
    additionalPaths,
  );
  return { ...sources, disabled, withheld };
});

/** Scan disabled sources last so they cannot take the name of an enabled
 *  skill. Keep their issues visible in the settings and CLI listings. */
const discoverNow = Effect.fn('discoverNow')(function* (
  roots: SkillRoots,
  additionalPaths?: readonly string[],
) {
  const { active, inactive, disabled, withheld } = yield* hostSources(
    roots,
    additionalPaths,
  );
  const found = yield* discoverSkillSources([...active, ...inactive]);
  const result = {
    skills: found.skills,
    errors: [
      ...withheld.map(({ reason }) =>
        issue('warning', reason, { code: 'source_error' }),
      ),
      ...found.errors,
    ],
  };
  return { result, disabled };
});

/** One discovered skill projected for a host display. */
function skillDisplayItem(
  entry: SourcedSkill,
  disabled: DisabledSkills,
): SkillDisplayItem {
  const { skill, source } = entry;
  return {
    name: skill.name,
    description: skill.description,
    scope: source.scope,
    label: source.label,
    path: skill.path,
    enabled: !isSkillDisabled(entry, disabled),
    locked: disabled.scopes.includes(source.scope),
  };
}

// The selected sources have already passed the source and plugin switches.
// Disable individual names after discovery so first-source precedence holds.
const readActiveSkills = Effect.fn('skills.readActive')(function* (
  active: readonly SkillSourceTier[],
  disabled: DisabledSkills,
) {
  const { skills, errors } = yield* discoverSkillSources(active);
  return {
    skills: skills.filter(({ skill }) => !disabled.names.includes(skill.name)),
    errors,
  };
});

/**
 * The skills the hosts list and activate, read for one session's roots:
 * project skills under its workspace, the user's under its storage root,
 * installed plugins' as they load now, and the bundled ones the host
 * installed. Every read answers with the discovery issues beside the skills.
 */
export const Skills = Object.freeze({
  /**
   * The complete inventory a settings page lists, each skill marked enabled
   * or not. A switched-off plugin's skills are hidden, not listed as
   * disabled: the plugin's switch is their one control.
   */
  display: Effect.fn('Skills.display')(function* (roots: SkillRoots) {
    const { result, disabled } = yield* discoverNow(roots);
    return {
      skills: result.skills
        .filter(({ source }) => !pluginOff(source, disabled))
        .map((entry) => skillDisplayItem(entry, disabled)),
      issues: result.errors.map(({ message, path }): SkillDisplayIssue => ({
        message,
        path,
      })),
    };
  }),
  /**
   * The skills agents are offered: every enabled one, in precedence order,
   * with each discovery issue in full. `additionalPaths` replaces the
   * host's custom roots for one read (the CLI's `skills list` flags).
   */
  enabled: Effect.fn('Skills.enabled')(function* (
    roots: SkillRoots,
    additionalPaths?: readonly string[],
  ) {
    const { result, disabled } = yield* discoverNow(roots, additionalPaths);
    return {
      skills: result.skills
        .filter((entry) => !isSkillDisabled(entry, disabled))
        .map((entry) => skillDisplayItem(entry, disabled)),
      issues: result.errors,
    };
  }),
} as const);

/** One discovered skill as a step lists it: its name and listing text. */
const catalogEntry = ({ skill, source }: SourcedSkill): SkillCatalogEntry => ({
  name: skill.name,
  text: `- ${skill.name}: ${skill.description}\n  Source: ${source.label}\n  Path: ${skill.path}`,
});

/** The section of a step's system text that lists `skills`. */
export const skillsSection = (skills: readonly SkillCatalogEntry[]): string =>
  `<available_skills>\nEach entry gives a skill's name, description, and the path to its SKILL.md instructions. Relative links in a skill resolve against its own directory.\n${skills.map(({ text }) => text).join('\n')}\n</available_skills>`;

/**
 * The block a message carries to activate one skill: the instruction to
 * use it, and its body with the app's `${<NAMESPACE>_SKILL_DIR}` resolved.
 */
function formatRuntimeSkillActivation(
  { skill, source }: SourcedSkill,
  namespace: string,
): string {
  const directory = path.dirname(skill.path);
  const body = escapeText(
    skill.body.replaceAll(
      `\${${appEnvName(namespace, 'SKILL_DIR')}}`,
      // A function: a `$` in the path is not a replacement pattern.
      () => directory,
    ),
  );
  return [
    '<skill_activation>',
    `The user selected the ${escapeText(skill.name)} skill. Use these instructions for the next substantive user request. Resolve relative file references against the skill_directory.`,
    `<skill name="${escapeAttr(skill.name)}">`,
    `<source>${escapeText(source.label)}</source>`,
    `<path>${escapeText(skill.path)}</path>`,
    `<skill_directory>${escapeText(directory)}</skill_directory>`,
    '<instructions>',
    body,
    '</instructions>',
    '</skill>',
    '</skill_activation>',
  ].join('\n');
}

/**
 * `text` as the message that activates `names`, the skills a user picked
 * from {@link Skills.enabled}: each one's activation block, in the order
 * named, then the request. A name that is malformed or no longer enabled,
 * or more than `ACTIVATED_SKILLS_MAX` of them, is rejected.
 */
export const skillActivationText = Effect.fn('skills.activationText')(
  function* (roots: SkillRoots, names: readonly string[], text: string) {
    const wanted = yield* Schema.decodeUnknownEffect(ActivatedSkillsSchema)(
      names,
    ).pipe(
      Effect.mapError(
        (error) =>
          new Rejected({ reason: `Activated skills: ${error.message}` }),
      ),
    );
    const { active, disabled } = yield* hostSources(roots);
    const { skills } = yield* readActiveSkills(active, disabled);
    const { namespace } = roots.config.catalog;
    const blocks: string[] = [];
    for (const name of new Set(wanted)) {
      const entry = skills.find(({ skill }) => skill.name === name);
      if (entry === undefined)
        return yield* new Rejected({
          reason: `The skill ${name} is not enabled.`,
        });
      blocks.push(formatRuntimeSkillActivation(entry, namespace));
    }
    return [
      blocks.join('\n\n'),
      '<user_request>',
      escapeText(text),
      '</user_request>',
    ].join('\n');
  },
);

/**
 * The skills one step draws on: discovery's enabled set over core sources
 * and the plugins the step pinned (`contributors`), whatever a tool
 * plugin's switch says; a plugin the step does not draw on is read as
 * switched off, so its skills neither list nor take a name. `catalog` is
 * what it lists, the first SKILL_CATALOG_MAX_SKILLS in discovery's order
 * (source precedence, then skill directory); `named` is each skill of
 * `named` it draws on, past that bound.
 */
export const loadRuntimeSkillCatalog = Effect.fn('skills.runtimeCatalog')(
  function* (run: {
    /** The run's session roots: its workspace (undefined with no folder
     *  open), its storage root, and its configuration. */
    readonly roots: SkillRoots;
    /** The installed plugins the step accepted, and every plugin whose
     *  skills it draws on, by id. */
    readonly skills: {
      readonly plugins: readonly LoadablePlugin[];
      readonly contributors: ReadonlySet<string>;
    };
    /** Skills to resolve by name: the activated ones, or a resumed step's
     *  recorded listing. */
    readonly named?: readonly string[];
  }) {
    const { plugins, contributors } = run.skills;
    const disabled: DisabledSkills = {
      ...readSkillSwitches(run.roots.config),
      plugin: (id) => !contributors.has(id),
    };
    const { active } = yield* skillSources(run.roots, plugins, disabled);
    const result = yield* readActiveSkills(active, disabled);
    const named = new Set(run.named);
    return {
      catalog: result.skills
        .slice(0, SKILL_CATALOG_MAX_SKILLS)
        .map(catalogEntry),
      named: result.skills
        .filter(({ skill }) => named.has(skill.name))
        .map(catalogEntry),
      issues: result.errors,
    };
  },
);
