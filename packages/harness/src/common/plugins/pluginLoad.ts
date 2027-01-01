// Which installed plugins are on, and what each loads.
//
// Installing or enabling a plugin is what loads it: nothing else is asked,
// and a plugin that is on loads as it is, edits and updates included. What a
// project folder holds is never read as a plugin: only the install record,
// which is this user's own, names one.
//
// Hooks run out of process (`./pluginHooks`). A plugin with LSP servers is
// refused: the harness does not run them yet.

// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Array as Arr,
  Effect,
  FileSystem,
  Number as Num,
  Result,
} from 'effect';

// Local imports - shared contracts
import type { InstalledPlugin } from '@shared/schemas';

// Local imports - plugin record and reading
import { withLogChannel } from '@logger/effectLog';
import type { AppState } from '@shared/config/settings';
import { CommandDirs } from '@utils/system/platformPaths';
import {
  findInstalled,
  namedInstalled,
  readInstalled,
  updateInstalled,
} from './installRecord';
import { revisionKey } from './mcpServers';
import type { NativeEntry } from './nativeEntry';
import { pluginDigest } from './pluginDigest';
import { hookShell, NO_SHELL } from './pluginHooks';
import {
  countSkills,
  ioError,
  PluginError,
  readInstalledPlugin,
  type ResolvedPlugin,
} from './pluginManifest';
import type { ConfiguredHook } from './hookConfig';

/** The recorded plugin as it is now: read from its folder, with the digest
 *  of what it ships. */
const readNow = Effect.fnUntraced(function* (record: InstalledPlugin) {
  const plugin = yield* readInstalledPlugin(record);
  return { record, plugin, revision: yield* pluginDigest(record.path) };
});

/** Why a plugin with LSP servers is refused. */
const codeRejection = (name: string, plugin: ResolvedPlugin) =>
  `Plugin ${name} ships ${plugin.code.join(', ')}, which this build does not run yet, so it cannot be enabled.`;

/** What a hook runs, as one line. */
const commandLine = ({
  command,
  args = [],
}: Pick<ConfiguredHook, 'command' | 'args'>) => [command, ...args].join(' ');

/** A hook's event, matcher and command, as `texra plugin show` lists it. */
export const describeHook = (hook: ConfiguredHook): Effect.Effect<string> =>
  Effect.map(
    CommandDirs,
    (appDirs) =>
      `${hook.event}${hook.matcher ? ` [${hook.matcher}]` : ''}: runs \`${commandLine(hook)}\` (timeout ${hook.timeoutSeconds}s)${hook.args === undefined && hookShell(appDirs()) === null ? `; ${NO_SHELL}` : ''}`,
  );

/** How many skills the plugin's skill directories hold. */
const pluginSkillCount = (record: InstalledPlugin, plugin: ResolvedPlugin) =>
  Effect.forEach(
    plugin.skills.map((skill) => path.join(record.path, skill)),
    countSkills,
    { concurrency: 'unbounded' },
  ).pipe(Effect.map(Num.sumAll));

/** Enable the recorded plugin `name`. One that cannot be read or run is
 *  refused, and stays off. */
export const enablePlugin = Effect.fn('enablePlugin')(function* (name: string) {
  const record = yield* Effect.fromResult(
    findInstalled(yield* readInstalled, name),
  );
  const plugin = yield* readInstalledPlugin(record);
  if (plugin.code.length > 0)
    return yield* new PluginError({ message: codeRejection(name, plugin) });
  yield* updateInstalled(record, (found) => ({ ...found, enabled: true }));
});

/** Disable a plugin, keeping its installation and pin. A process
 *  that already loaded its native module keeps it until shutdown. */
export const disablePlugin = (name: string) =>
  updateInstalled(name, (found) => ({ ...found, enabled: false }));

/** One installed plugin as a listing reports it: read now, with what it
 *  carries, or unreadable, with why and nothing a read would have found. */
export type PluginListing =
  | (InstalledPlugin & {
      readonly skillCount: number;
      readonly commandCount: number;
      readonly agentCount: number;
      /** The programs it carries, by the name each is started by. */
      readonly programs: readonly string[];
      /** Its MCP servers' names, as its tools carry them. */
      readonly mcpServers: readonly string[];
      /** Its native entry, as its file declares it. */
      readonly native: NativeEntry | null;
      /** The digest of what it ships now. */
      readonly revision: string;
      /** Its command hooks, and the configured ones the harness does not
       *  run. */
      readonly hooks: readonly ConfiguredHook[];
      readonly unsupportedHooks: readonly string[];
      /** Code components, which keep it from being enabled (LSP servers). */
      readonly code: readonly string[];
      readonly ignored: readonly string[];
    })
  | (InstalledPlugin & {
      /** Why the plugin cannot be read now. */
      readonly problem: string;
    });

/** The installed plugins named `names`, or every one when none is named,
 *  as a listing reports them now: only those are read and digested. */
export const listPlugins = Effect.fn('listPlugins')(function* (
  names: readonly string[],
) {
  const listed = yield* namedInstalled(yield* readInstalled, names);
  return yield* Effect.forEach(
    listed,
    (record): Effect.Effect<PluginListing, never, FileSystem.FileSystem> =>
      Effect.gen(function* () {
        const { plugin, revision } = yield* readNow(record);
        const skillCount = yield* pluginSkillCount(record, plugin);
        return {
          ...record,
          version: plugin.version,
          description: plugin.description,
          skillCount,
          commandCount: plugin.commands.length,
          agentCount: plugin.agents.length,
          programs: plugin.programs.loaded.map(({ name }) => name),
          mcpServers: plugin.mcpServers.map((server) => server.name),
          native: plugin.native,
          revision,
          hooks: plugin.hooks.hooks,
          unsupportedHooks: plugin.hooks.unsupported,
          code: plugin.code,
          ignored: plugin.ignored,
        };
      }).pipe(
        Effect.catchTag('PluginError', (error) =>
          Effect.succeed({ ...record, problem: error.message }),
        ),
      ),
    { concurrency: 4 },
  );
});

/** The id every installed Claude Code or Codex plugin's contributions
 *  carry, its tools and its skills alike: `plugin:<name>`. */
export const installedPluginId = (name: string): string => `plugin:${name}`;

/** Whether a catalog entry's plugin is an installed plugin. */
export const isInstalledPluginId = (plugin: string): boolean =>
  plugin.startsWith('plugin:');

/** An enabled plugin, as read now. */
export interface LoadablePlugin {
  readonly record: InstalledPlugin;
  readonly plugin: ResolvedPlugin;
  /** The digest of what it ships: a loader keyed on it restarts what it
   *  started when a file of the plugin changes. */
  readonly revision: string;
  /** The per-install key its servers' env and header values are digested under. */
  readonly envKey: string;
}

/** The enabled plugins that load, and why each other is not loaded
 *   (`plugin` null: none could be read). */
interface InstalledPluginLoad {
  readonly loadable: readonly LoadablePlugin[];
  readonly withheld: readonly { plugin: string | null; reason: string }[];
}

/**
 * Read the install record and the key once. Each enabled plugin's files are
 * read only when that plugin is needed.
 */
const enabledPluginSources = Effect.gen(function* () {
  const enabled = (yield* readInstalled).filter((record) => record.enabled);
  if (enabled.length === 0) return { sources: [] };
  const envKey = yield* Effect.mapError(revisionKey, ioError);
  const sources = enabled.map((record) => ({
    name: record.name,
    load: Effect.map(Effect.result(readNow(record)), (read) => {
      const withhold = (reason: string) =>
        Result.fail({ plugin: record.name, reason });
      if (Result.isFailure(read)) {
        return withhold(
          `Plugin ${record.name} is not loaded: ${read.failure.message}`,
        );
      }
      const { plugin, revision } = read.success;
      if (plugin.code.length > 0) {
        return withhold(codeRejection(record.name, plugin));
      }
      return Result.succeed({
        record,
        plugin,
        revision,
        envKey,
      } satisfies LoadablePlugin);
    }),
  }));
  return { sources };
}).pipe(
  Effect.catch((error) =>
    Effect.succeed({
      sources: [],
      issue: `No installed plugin is loaded: ${error.message}`,
    }),
  ),
);

/** The enabled plugin `name` as it loads now, or why it does not: it is not
 *  installed or not enabled, the record cannot be read, or its load is
 *  withheld. Only its own files are read. */
export const loadEnabledPlugin = Effect.fn('loadEnabledPlugin')(function* (
  name: string,
): Effect.fn.Return<
  Result.Result<LoadablePlugin, string>,
  never,
  AppState | FileSystem.FileSystem
> {
  const enabled = yield* enabledPluginSources;
  if ('issue' in enabled) {
    yield* Effect.logWarning(enabled.issue).pipe(withLogChannel('plugins'));
    return Result.fail(enabled.issue);
  }
  const owner = enabled.sources.find((source) => source.name === name);
  if (owner === undefined)
    return Result.fail(`plugin ${name} is not installed or not enabled.`);
  return Result.mapError(yield* owner.load, ({ reason }) => reason);
});

/** Every enabled plugin that loads now and why any other is held back.
 *  An unreadable record loads nothing and says why. */
export const readInstalledPluginLoad: Effect.Effect<
  InstalledPluginLoad,
  never,
  AppState | FileSystem.FileSystem
> = Effect.gen(function* () {
  const enabled = yield* enabledPluginSources;
  if ('issue' in enabled)
    return {
      loadable: [],
      withheld: [{ plugin: null, reason: enabled.issue }],
    };
  const reads = yield* Effect.forEach(enabled.sources, ({ load }) => load, {
    concurrency: 4,
  });
  const [loadable, withheld] = Arr.separate(reads);
  return { loadable, withheld };
}).pipe(Effect.withSpan('readInstalledPluginLoad'));
