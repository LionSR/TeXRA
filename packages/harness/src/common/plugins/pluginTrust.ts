// Trust in an installed plugin, and what an enabled, trusted plugin loads.
//
// Enabling a plugin asks the user to trust it as it is, showing what it
// declares (`enablePlugin`); the accepted decision is recorded in the
// plugin's row of the install record through the state store's single
// writer. The decision covers the plugin's version and its digest
// (`./pluginDigest`): every file it ships, and each MCP server's spec, env
// values and the files outside the plugin it runs, and the scripts its
// hooks run outside the plugin. A changed digest asks again.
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
  Record,
  Result,
} from 'effect';

// Local imports - shared contracts
import {
  pluginSourceText,
  type InstalledPlugin,
  type PluginTrust,
  type PluginTrustRequest,
} from '@shared/schemas';

// Local imports - plugin record, reading and digest
import { withLogChannel } from '@logger/effectLog';
import type { AppState } from '@shared/config/settings';
import { CommandDirs } from '@utils/system/platformPaths';
import {
  findInstalled,
  namedInstalled,
  readInstalled,
  updateInstalled,
} from './installRecord';
import { revisionKey, type McpServerConfig } from './mcpServers';
import {
  describeProvides,
  NATIVE_ENTRY_FILE,
  type NativeEntry,
} from './nativeEntry';
import { pluginDigest, type PluginRuns } from './pluginDigest';
import { hookShell, NO_SHELL } from './pluginHooks';
import {
  countSkills,
  ioError,
  PluginError,
  pluginServerName,
  readInstalledPlugin,
  type ResolvedPlugin,
} from './pluginManifest';
import type { ConfiguredHook } from './hookConfig';

/**
 * The recorded plugin as it is now: read from its folder, the trust
 * decision it needs (`key`, its servers' env values digested under
 * `envKey`), what that digest read of what it runs, and whether the user
 * trusts it as it is. The one reading the review, a listing and a load
 * share.
 */
const readNow = Effect.fnUntraced(function* (
  record: InstalledPlugin,
  envKey: string,
) {
  const plugin = yield* readInstalledPlugin(record);
  const { digest, runs } = yield* pluginDigest(record.path, plugin, envKey);
  const key: PluginTrust = { version: plugin.version ?? null, digest };
  const trusted =
    record.trust?.version === key.version && record.trust.digest === digest;
  return { record, plugin, key, runs, trusted };
});
/** A recorded plugin as `readNow` read it. */
type PluginNow = Effect.Success<ReturnType<typeof readNow>>;

/** The per-install key env values are digested under, as a plugin error. */
const envKeyNow = Effect.mapError(revisionKey, ioError);

/** Why a plugin with LSP servers is refused. */
const codeRejection = (name: string, plugin: ResolvedPlugin) =>
  `Plugin ${name} ships ${plugin.code.join(', ')}, which this build does not run yet, so it cannot be enabled.`;

/** What a hook or a server runs, as one line. */
const commandLine = ({
  command,
  args = [],
}: Pick<ConfiguredHook, 'command' | 'args'>) => [command, ...args].join(' ');

/** A hook's event, matcher and command, as the prompt and a listing show it. */
export const describeHook = (hook: ConfiguredHook): Effect.Effect<string> =>
  Effect.map(
    CommandDirs,
    (appDirs) =>
      `${hook.event}${hook.matcher ? ` [${hook.matcher}]` : ''}: runs \`${commandLine(hook)}\` (timeout ${hook.timeoutSeconds}s)${hook.args === undefined && hookShell(appDirs()) === null ? `; ${NO_SHELL}` : ''}`,
  );

/** One of the plugin `plugin`'s servers, under the name the plugin gives
 *  it. */
const describeServer = (plugin: string, server: McpServerConfig) => {
  const [does, set] =
    server.type === 'http'
      ? [`connects to \`${server.url}\``, server.headers]
      : [`runs \`${commandLine(server)}\``, server.env];
  return `${server.name.slice(pluginServerName(plugin, '').length)}: ${does}${
    Record.isEmptyRecord(set)
      ? ''
      : ` with ${Object.keys(set).toSorted().join(', ')} set`
  }`;
};

/** How many skills the plugin's skill directories hold. */
const pluginSkillCount = (record: InstalledPlugin, plugin: ResolvedPlugin) =>
  Effect.forEach(
    plugin.skills.map((skill) => path.join(record.path, skill)),
    countSkills,
    { concurrency: 'unbounded' },
  ).pipe(Effect.map(Num.sumAll));

/** Characters a surface breaks a line at, acts on, reorders text by or draws
 *  nothing for. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;

/** `text`, which a plugin wrote, with each such character written out: it
 *  can neither hide a part of itself nor add a line to the review. */
const spelledOut = (text: string): string =>
  text.replaceAll(UNSEEN, (char) =>
    char === '\n' ? '\\n' : `\\u{${char.codePointAt(0)?.toString(16)}}`,
  );

/** The capabilities a plugin declares, as the trust prompt lists them:
 *  what it runs as its digest read it (`runs`). */
const reviewLines = Effect.fn('pluginTrust.reviewLines')(function* (
  record: InstalledPlugin,
  plugin: ResolvedPlugin,
  runs: PluginRuns,
) {
  const skillCount = yield* pluginSkillCount(record, plugin);
  const lines = [
    `Source: ${pluginSourceText(record)}`,
    `Skills: ${skillCount}; commands: ${plugin.commands.length}; agents: ${plugin.agents.length} (loaded as ${plugin.name}:<name>)`,
  ];
  if (runs.servers.length === 0) lines.push('MCP servers: none');
  else {
    lines.push(
      'MCP servers (each runs as a process on this machine, or connects to the address shown and sends it what its tools are called with; each call of its tools asks under your approval policy):',
    );
    for (const { server, external: files } of runs.servers) {
      lines.push(`  ${describeServer(plugin.name, server)}`);
      for (const external of files)
        lines.push(
          `    external ${external.role}: ${external.path} (trusted by its path, size and date, not its content)`,
        );
    }
  }
  const { loaded, refused } = plugin.programs;
  if (loaded.length === 0 && refused.length === 0) lines.push('Programs: none');
  else {
    lines.push(
      'Programs (each is JavaScript the plugin wrote, run in the script sandbox when you or a model starts it by name; it acts only through the tools it lists, which your tool switches and approvals still govern, and the agents it starts are not asked about one by one):',
    );
    for (const program of loaded)
      lines.push(
        `  ${program.name}: ${program.description} (tools: ${program.tools.join(', ') || 'none'})`,
      );
    for (const line of refused) lines.push(`  ${line}`);
  }
  if (plugin.native === null) lines.push('Native code: none');
  else
    lines.push(
      `Native code (${NATIVE_ENTRY_FILE}: ${plugin.native.description}): a module that runs inside this process, as you, with everything the process can reach (your files, the network, your credentials and every open session). It is not sandboxed. Each call of its tools asks under your approval policy, as an MCP server’s tool does, whatever the module declares; a call that fails, crashes or runs past its deadline fails alone. What it does outside an Effect cannot be contained: a loop that never yields, \`process.exit\` or a crash in a native addon stops this process.`,
      `  It contributes ${describeProvides(plugin.native.provides)}; a module that contributes anything else is not loaded.`,
      '  Each process of this app loads native modules once. Restart it to apply later changes, even if you disable or remove the plugin.',
    );
  const { unsupported } = plugin.hooks;
  if (runs.hooks.length === 0) lines.push('Hooks: none');
  else {
    lines.push(
      'Hooks (each runs as a process in the workspace, as you, with only PATH, HOME and the CLAUDE_* paths set; it can deny a tool call, rewrite its input, answer the approval the call would ask for or ask a person instead, add text the model reads, and keep a run going past the end of a turn once; it cannot approve what the approval policy denies):',
    );
    for (const { hook, pin } of runs.hooks) {
      lines.push(`  ${yield* describeHook(hook)}`);
      if (pin.kind === 'dynamic') {
        lines.push(
          `    cannot pin what this runs (${pin.reason}): trust covers its exact text, ${JSON.stringify(commandLine(hook))}, and a change to it asks again`,
        );
        continue;
      }
      for (const file of pin.files) {
        if (file.kind === 'program')
          lines.push(
            `    program: ${file.path} (trusted by its path, size and date, not its content)`,
          );
        else if (file.sha256 === null)
          lines.push(
            `    names ${file.path}, not one of the plugin’s files, which does not exist now (creating it asks again)`,
          );
        else
          lines.push(
            `    runs ${file.path}, not one of the plugin’s files (trusted by its content: an edit asks again)`,
          );
      }
    }
  }
  if (unsupported.length > 0)
    lines.push(
      'Hooks this build does not run:',
      ...unsupported.map((line) => `  ${line}`),
    );
  lines.push(
    'Trust covers this version, every file in the plugin, its servers’ settings, each hook’s text and the scripts its hooks run: a change to any of them asks again.',
  );
  if (plugin.ignored.length > 0)
    lines.push(`Not loaded: ${plugin.ignored.join(', ')}`);
  lines.push(...plugin.warnings);
  return lines.map(spelledOut);
});

/** The recorded plugin `name` as it is now, with the trust it needs: the
 *  read an enable acts on (`enableAsRead`). A code plugin is refused. */
export const readRecordedPlugin = Effect.fn('readRecordedPlugin')(function* (
  name: string,
) {
  const record = yield* Effect.fromResult(
    findInstalled(yield* readInstalled, name),
  );
  const now = yield* readNow(record, yield* envKeyNow);
  if (now.plugin.code.length > 0)
    return yield* new PluginError({ message: codeRejection(name, now.plugin) });
  return now;
});

/**
 * Enable the plugin as `now` read it (`readRecordedPlugin`). One the user
 * trusts as it is is enabled at once; otherwise `confirm` shows what it
 * declares, and only an accepted review is recorded, with the switch, in
 * one write: the version and digest that read found. A caller whose own
 * rule asks about a trusted plugin hands in the read as not trusted.
 */
export const enableAsRead = Effect.fn('enableAsRead')(function* <E, R>(
  now: PluginNow,
  confirm: (review: PluginTrustRequest) => Effect.Effect<boolean, E, R>,
) {
  const { record, plugin, key, runs } = now;
  if (!now.trusted) {
    const review: PluginTrustRequest = {
      plugin: record.name,
      ...(key.version !== null && { version: spelledOut(key.version) }),
      digest: key.digest,
      path: spelledOut(record.path),
      native: plugin.native !== null,
      review: yield* reviewLines(record, plugin, runs),
    };
    if (!(yield* confirm(review))) return 'declined' as const;
  }
  // One decision per plugin: trusting it now replaces the last one.
  yield* updateInstalled(record, (found) => ({
    ...found,
    enabled: true,
    trust: key,
  }));
  return 'enabled' as const;
});

/** Enable the recorded plugin `name` as it is now (`enableAsRead`); a code
 *  plugin is refused before anything is asked. */
export const enablePlugin = <E, R>(
  name: string,
  confirm: (review: PluginTrustRequest) => Effect.Effect<boolean, E, R>,
) =>
  Effect.flatMap(readRecordedPlugin(name), (now) => enableAsRead(now, confirm));

/** Disable a plugin, keeping its installation, pin and trust. A process
 *  that already loaded its native module keeps it until shutdown. */
export const disablePlugin = (name: string) =>
  updateInstalled(name, (found) => ({ ...found, enabled: false }));

/** One installed plugin as a listing reports it: read now, with what it
 *  carries and whether the user trusts it as it is, or unreadable, with
 *  why and nothing a read would have found. */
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
      /** Whether the user trusts it as it is now. */
      readonly trusted: boolean;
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
  const envKey = yield* envKeyNow;
  return yield* Effect.forEach(
    listed,
    (record): Effect.Effect<PluginListing, never, FileSystem.FileSystem> =>
      Effect.gen(function* () {
        const { plugin, trusted } = yield* readNow(record, envKey);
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
          trusted,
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

/** An enabled plugin the user trusts as it is, as read now. */
export interface LoadablePlugin {
  readonly record: InstalledPlugin;
  readonly plugin: ResolvedPlugin;
  /** The decision it loads under: what it ships or runs changes exactly
   *  when this does, so a loader keyed on it restarts what it started. */
  readonly trust: PluginTrust;
  /** The per-install key its servers' env values are digested under. */
  readonly envKey: string;
}

/** What the enabled plugins load: the trusted ones, and why each other is
 *  not loaded (`plugin` null: none could be read). */
interface InstalledPluginLoad {
  readonly loadable: readonly LoadablePlugin[];
  readonly withheld: readonly { plugin: string | null; reason: string }[];
}

/**
 * Read the install record and the key once. Each enabled plugin's trust
 * check reads its files only when that plugin is needed.
 */
const enabledPluginSources = Effect.gen(function* () {
  const enabled = (yield* readInstalled).filter((record) => record.enabled);
  if (enabled.length === 0) return { sources: [] };
  const envKey = yield* envKeyNow;
  const sources = enabled.map((record) => ({
    name: record.name,
    load: Effect.map(Effect.result(readNow(record, envKey)), (read) => {
      const withhold = (reason: string) =>
        Result.fail({ plugin: record.name, reason });
      if (Result.isFailure(read)) {
        return withhold(
          `Plugin ${record.name} is not loaded: ${read.failure.message}`,
        );
      }
      const { plugin, key, trusted } = read.success;
      if (plugin.code.length > 0) {
        return withhold(codeRejection(record.name, plugin));
      }
      if (!trusted) {
        let change = 'what it ships or runs changed since you trusted it';
        if (record.trust === undefined)
          change = 'it is enabled but was never trusted';
        else if (record.trust.version !== key.version)
          change = `its version changed (${record.trust.version ?? 'none'} -> ${key.version ?? 'none'}) since you trusted it`;
        return withhold(
          `Plugin ${record.name} is not loaded: ${change}. Enable it again to review it.`,
        );
      }
      return Result.succeed({
        record,
        plugin,
        trust: key,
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
    yield* Effect.logWarning(enabled.issue).pipe(withLogChannel('pluginTrust'));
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
