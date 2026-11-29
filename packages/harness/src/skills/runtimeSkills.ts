import { Context, Effect, Schema } from 'effect';

import {
  installedPluginId,
  readInstalledPluginLoad,
  type InstalledPluginLoad,
} from '@common/plugins/pluginTrust';

import {
  ActivatedSkillsSchema,
  SKILL_CATALOG_MAX_SKILLS,
  type ActiveSkillSourceScope,
  type SkillDisplayIssue,
  type SkillDisplayItem,
} from '@shared/schemas';
import { Rejected } from '@shared/session/runtimeRequest';
import { readDisabledTools } from '@shared/state/disabledTools';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { Settings } from '@shared/config/settings';
import type { SettingsStores } from '@shared/config/settings';
import { isPathWithin } from '@utils/core/pathCore';
import { canonicalizePath } from '@utils/files/canonicalPath';
import { ensureError, toErrorMessage } from '@utils/errors/errorMessage';
import { appEnvName } from '@utils/system/appNamespace';
import { homeDirectory } from '@utils/system/platformPaths';

import { issue } from './skillLoader';
import {
  discoverSkillSources,
  type DiscoverSkillSourcesResult,
  type SkillSource,
  type SourcedSkill,
} from './loadSkills';

import {
  skillTiers,
  type SkillSourceCall,
  type SkillSourceOptions,
} from './skillSources';
import {
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
} from '@shared/state/stateSettings';

/** One skill in a step's catalog, as the prompt lists it, with the plugin
 *  that ships it (null for a core source) and the directory tools may read
 *  while a step lists or activated it (null when the workspace already
 *  holds it). A step discovers its catalog; the system text it sends and
 *  the names it lists are what is recorded. */
export interface SkillCatalogEntry {
  readonly plugin: string | null;
  readonly name: string;
  readonly text: string;
  readonly directory: string | null;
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
      'resourcesPath' | 'projectDataDirName' | 'pluginIds' | 'options'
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
 * loads nothing is a discovery issue, so every listing names it. `options`
 * replaces the host's options for one call: the CLI's `skills list`
 * flags.
 */
const discoverRuntimeSkills = Effect.fn('discoverRuntimeSkills')(function* (
  roots: Pick<SkillRoots, 'workspace' | 'storageRoot'>,
  plugins: InstalledPluginLoad,
  disabled: DisabledSkills,
  options?: SkillSourceOptions,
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
          options: options ?? host.options,
          cwd: roots.workspace,
          home,
          storageRoot: roots.storageRoot,
          plugins: plugins.loadable,
        });
  // A switched-off source is read after every source that is on, so a skill
  // it holds never takes the name of one a person can use.
  const off = (source: SkillSource) =>
    disabled.scopes.includes(source.scope) || pluginOff(source, disabled);
  const keep = (wanted: boolean) =>
    tiers.map((tier) => ({
      ...tier,
      sources: tier.sources.filter((source) => off(source) === wanted),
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

/** Whether a switch above the skill's own keeps it off: its source's or
 *  its plugin's. */
const isSkillLocked = (
  { source }: SourcedSkill,
  disabled: DisabledSkills,
): boolean =>
  disabled.scopes.includes(source.scope) || pluginOff(source, disabled);

function isSkillDisabled(
  entry: SourcedSkill,
  disabled: DisabledSkills,
): boolean {
  return (
    disabled.names.includes(entry.skill.name) || isSkillLocked(entry, disabled)
  );
}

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
    locked: isSkillLocked(entry, disabled),
  };
}

/** Discover only skills that may be injected or explicitly activated. */
function loadEnabledRuntimeSkills(
  roots: Pick<SkillRoots, 'workspace' | 'storageRoot'>,
  plugins: InstalledPluginLoad,
  disabled: DisabledSkills,
  options?: SkillSourceOptions,
) {
  return Effect.map(
    discoverRuntimeSkills(roots, plugins, disabled, options),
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
   * with each discovery issue in full. `options` replaces the host's source
   * options for one read (the CLI's `skills list` flags).
   */
  enabled: Effect.fn('Skills.enabled')(function* (
    roots: SkillRoots,
    options?: SkillSourceOptions,
  ) {
    const disabled = yield* readDisabledSkills(roots);
    const result = yield* loadEnabledRuntimeSkills(
      roots,
      yield* readInstalledPluginLoad(roots),
      disabled,
      options,
    );
    return {
      skills: result.skills.map((entry) => skillDisplayItem(entry, disabled)),
      issues: result.errors,
    };
  }),
} as const);

/** A skill's directory could not be resolved to its canonical place. */
class SkillDirectoryUnverified extends Schema.TaggedError<SkillDirectoryUnverified>()(
  'SkillDirectoryUnverified',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * One discovered skill as a step lists it: its plugin, name and listing
 * text, and the directory tools may read while the step lists or activated
 * it: its canonical place (the one pipeline external-root lookups use), when
 * outside the workspace, which already holds the rest. One whose place
 * cannot be verified is not granted, which is worth a warning, not a run.
 */
const catalogEntry = (
  workspaceRoot: string | undefined,
  { skill, source }: SourcedSkill,
): Effect.Effect<SkillCatalogEntry> =>
  Effect.try({
    try: () => canonicalizePath(skill.baseDir),
    catch: (cause) =>
      new SkillDirectoryUnverified({
        message: ensureError(cause).message,
        cause,
      }),
  }).pipe(
    Effect.map((real) =>
      workspaceRoot !== undefined && isPathWithin(workspaceRoot, real)
        ? null
        : real,
    ),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning(
          `Skill ${skill.name} is not readable by tools: ${toErrorMessage(error)}`,
        ),
        null,
      ),
    ),
    Effect.map((directory) => ({
      plugin: pluginIdOf(source) ?? null,
      name: skill.name,
      text: `- ${skill.name}: ${skill.description}\n  Source: ${source.label}\n  Path: ${skill.path}`,
      directory,
    })),
  );

/**
 * The block a message carries to activate one skill: the instruction to
 * use it, and its body with the app's `${<NAMESPACE>_SKILL_DIR}` resolved.
 */
function formatRuntimeSkillActivation(
  { skill, source }: SourcedSkill,
  namespace: string,
): string {
  const body = escapeText(
    skill.body.replaceAll(
      `\${${appEnvName(namespace, 'SKILL_DIR')}}`,
      skill.baseDir,
    ),
  );
  return [
    '<skill_activation>',
    `The user selected the ${escapeText(skill.name)} skill. Use these instructions for the next substantive user request. Resolve relative file references against the skill_directory.`,
    `<skill name="${escapeAttr(skill.name)}">`,
    `<source>${escapeText(source.label)}</source>`,
    `<path>${escapeText(skill.path)}</path>`,
    `<skill_directory>${escapeText(skill.baseDir)}</skill_directory>`,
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

export const loadRuntimeSkillCatalog = Effect.fn('skills.runtimeCatalog')(
  function* (run: {
    /** The run's session roots: its workspace (undefined with no folder
     *  open), its storage root, and the slots holding its disabled-skill
     *  lists. */
    readonly roots: SkillRoots;
    /** The installed plugins the step accepted. */
    readonly plugins: InstalledPluginLoad;
    /** Skills to resolve by name from everything discovery enables, past
     *  the listing's bound: the activated ones, or a resumed step's
     *  recorded listing. */
    readonly named?: readonly string[];
  }) {
    // The enabled set the hosts list, with every tool plugin's skills
    // whatever its switch: the step lists those of the plugins it pinned.
    const disabled = yield* readSkillSwitches(run.roots);
    const result = yield* loadEnabledRuntimeSkills(run.roots, run.plugins, {
      ...disabled,
      plugins: [],
    });
    // Discovery orders by source precedence and then skill directory. The
    // bound applies to what a reader lists, after its switch filter, so a
    // switched-off plugin's skills never push an enabled one out: the
    // catalog keeps the first SKILL_CATALOG_MAX_SKILLS of core sources and
    // of each plugin, and each step bounds what it lists (`openStep`).
    const kept = new Map<string | undefined, number>();
    const catalog = result.skills.filter(({ source }) => {
      const plugin = pluginIdOf(source);
      const count = kept.get(plugin) ?? 0;
      kept.set(plugin, count + 1);
      return count < SKILL_CATALOG_MAX_SKILLS;
    });
    const named = new Set(run.named);
    // A skill in both lists is canonicalized once.
    const built = new Map<SourcedSkill, SkillCatalogEntry>();
    const entryOf = (entry: SourcedSkill) => {
      const known = built.get(entry);
      return known === undefined
        ? catalogEntry(run.roots.workspace, entry).pipe(
            Effect.tap((made) => Effect.sync(() => built.set(entry, made))),
          )
        : Effect.succeed(known);
    };
    return {
      catalog: yield* Effect.forEach(catalog, entryOf),
      named: yield* Effect.forEach(
        result.skills.filter(({ skill }) => named.has(skill.name)),
        entryOf,
      ),
      issues: result.errors,
    };
  },
);
