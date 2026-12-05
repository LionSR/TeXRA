import path from 'node:path';

import { Context, Effect, Schema } from 'effect';

import {
  installedPluginId,
  readInstalledPluginLoad,
  type InstalledPluginLoad,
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
import { Settings } from '@shared/config/settings';
import type { SettingsStores } from '@shared/config/settings';
import { appEnvName } from '@utils/system/appNamespace';
import { homeDirectory } from '@utils/system/platformPaths';

import { issue } from './skillLoader';
import {
  discoverSkillSources,
  type DiscoverSkillSourcesResult,
  type SkillSource,
  type SourcedSkill,
} from './loadSkills';

import { skillTiers, type SkillSourceCall } from './skillSources';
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
  /** The tool plugins switched off, whose bundled skills go with them. */
  readonly plugins: readonly string[];
}

/**
 * The roots one skill read answers for: the workspace whose project skills
 * it finds (the home folder without one), the storage root whose `skills/`
 * holds the user's own, and the setting slots that switch skills, sources
 * and plugins off. A session's `WorkspaceRoots` is one.
 */
export type SkillRoots = SettingsStores & {
  readonly workspace: string | undefined;
  readonly storageRoot: string;
};

/**
 * Discover the host's skill sources for one workspace, with the
 * installed plugins that load (`plugins`, as the caller read them): the
 * enabled ones the user trusts as they are. Why each other enabled plugin
 * loads nothing is a discovery issue, so every listing names it.
 * `additionalPaths` replaces the host's custom roots for one call: the
 * CLI's `skills list` flags.
 */
const discoverRuntimeSkills = Effect.fn('discoverRuntimeSkills')(function* (
  roots: Pick<SkillRoots, 'workspace' | 'storageRoot'>,
  plugins: InstalledPluginLoad,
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
          storageRoot: roots.storageRoot,
          plugins: plugins.loadable,
        });
  // A switched-off source is read after every source that is on, so a skill
  // it holds never takes the name of one a person can use.
  const keep = (wanted: boolean) =>
    tiers.map((tier) => ({
      ...tier,
      sources: tier.sources.filter(
        (source) => sourceOff(source, disabled) === wanted,
      ),
    }));
  const result = yield* discoverSkillSources([...keep(false), ...keep(true)]);
  return {
    skills: result.skills,
    errors: [
      ...plugins.withheld.map(({ reason }) =>
        issue('warning', reason, { code: 'source_error' }),
      ),
      ...result.errors,
    ],
  } satisfies DiscoverSkillSourcesResult;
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
  return plugin !== undefined && disabled.plugins.includes(plugin);
};

/** Whether the source is switched off: its scope, or its plugin. */
const sourceOff = (source: SkillSource, disabled: DisabledSkills): boolean =>
  disabled.scopes.includes(source.scope) || pluginOff(source, disabled);

const isSkillDisabled = (
  { skill, source }: SourcedSkill,
  disabled: DisabledSkills,
): boolean =>
  disabled.names.includes(skill.name) || sourceOff(source, disabled);

/**
 * The disabled names and scopes of one workspace, read from the slots the
 * caller holds: a host settings surface passes its session roots, a run passes
 * the roots its prompt is being built for, so the answer is that project's
 * rather than the calling context's.
 */
function readSkillSwitches(stores: SettingsStores) {
  return Effect.all({
    names: Settings.get(stores, DISABLED_SKILLS_SETTING),
    scopes: Settings.get(stores, DISABLED_SKILL_SOURCES_SETTING),
  });
}

/**
 * {@link readSkillSwitches}, with the tool plugins switched off, read as the
 * tool catalog reads them: an unreadable record fails the listing rather
 * than showing every plugin's skills.
 */
const readDisabledSkills = Effect.fn('readDisabledSkills')(function* (
  stores: SettingsStores,
) {
  const plugins = [...(yield* readDisabledTools(stores.globalState))];
  return { ...(yield* readSkillSwitches(stores)), plugins };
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

/** Discover only skills that may be injected or explicitly activated. */
function loadEnabledRuntimeSkills(
  roots: Pick<SkillRoots, 'workspace' | 'storageRoot'>,
  plugins: InstalledPluginLoad,
  disabled: DisabledSkills,
  additionalPaths?: readonly string[],
) {
  return Effect.map(
    discoverRuntimeSkills(roots, plugins, disabled, additionalPaths),
    (result): DiscoverSkillSourcesResult => ({
      skills: result.skills.filter(
        (entry) => !isSkillDisabled(entry, disabled),
      ),
      // Keep discovery issues visible even for disabled sources so users
      // can repair a source before enabling it again.
      errors: result.errors,
    }),
  );
}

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
    const disabled = yield* readDisabledSkills(roots);
    const result = yield* discoverRuntimeSkills(
      roots,
      yield* readInstalledPluginLoad(roots),
      disabled,
    );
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
    const disabled = yield* readDisabledSkills(roots);
    const result = yield* loadEnabledRuntimeSkills(
      roots,
      yield* readInstalledPluginLoad(roots),
      disabled,
      additionalPaths,
    );
    return {
      skills: result.skills.map((entry) => skillDisplayItem(entry, disabled)),
      issues: result.errors,
    };
  }),
} as const);

/** One discovered skill as a step lists it: its name and listing text. */
const catalogEntry = ({ skill, source }: SourcedSkill): SkillCatalogEntry => ({
  name: skill.name,
  text: `- ${skill.name}: ${skill.description}\n  Source: ${source.label}\n  Path: ${skill.path}`,
});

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
    const { skills } = yield* loadEnabledRuntimeSkills(
      roots,
      yield* readInstalledPluginLoad(roots),
      yield* readDisabledSkills(roots),
    );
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
 * The skills one step draws on: discovery's enabled set, whatever a tool
 * plugin's switch says, kept to core sources and the plugins the step
 * pinned (`contributors`). `catalog` is what it lists, the first
 * SKILL_CATALOG_MAX_SKILLS in discovery's order (source precedence, then
 * skill directory), bounded after that filter so a plugin the step does not
 * draw on never pushes a listed skill out; `named` is each skill of
 * `named` it draws on, past that bound.
 */
export const loadRuntimeSkillCatalog = Effect.fn('skills.runtimeCatalog')(
  function* (run: {
    /** The run's session roots: its workspace (undefined with no folder
     *  open), its storage root, and the slots holding its disabled-skill
     *  lists. */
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
    const disabled = yield* readSkillSwitches(run.roots);
    const result = yield* loadEnabledRuntimeSkills(
      run.roots,
      { loadable: plugins, withheld: [] },
      { ...disabled, plugins: [] },
    );
    const drawn = result.skills.filter((entry) => {
      const plugin = pluginIdOf(entry.source);
      return plugin === undefined || contributors.has(plugin);
    });
    const named = new Set(run.named);
    return {
      catalog: drawn.slice(0, SKILL_CATALOG_MAX_SKILLS).map(catalogEntry),
      named: drawn
        .filter(({ skill }) => named.has(skill.name))
        .map(catalogEntry),
      issues: result.errors,
    };
  },
);
