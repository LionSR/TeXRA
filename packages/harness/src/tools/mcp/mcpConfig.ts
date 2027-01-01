/**
 * MCP servers as loaded plugins (`@tools/toolTable`): the storage root's
 * `mcp.json`, in the `.mcp.json` shape Claude Code reads
 * (`{ "mcpServers": { "<name>": … } }`, `@common/plugins/mcpServers`).
 *
 * The file is read when a run resolves its tools and declares an MCP tool
 * (`mcp__<server>__<tool>`, or `mcp__<server>__*` for every tool the server
 * lists), and only the servers the declarations name become plugins, so a
 * run that declares none reads nothing and starts nothing. Each is plugin
 * `mcp:<server>`; its revision, a digest of its spec (name, command, args
 * and env names, or name, address and header names) and of a keyed digest of
 * its env or header values, keys its connection, so an edited entry is a new
 * one (a new process) beside the one open runs keep, and is
 * what its tools record: an edited entry gives its tools a new identity,
 * and an unchanged one keeps it across restarts.
 *
 * A project's servers run in its session's server pool (`projectServers`,
 * held by `@tools/sessionTools`): one connection per server key (its revision
 * and an installed plugin's load key), shared by the project's runs and
 * steps, kept 30 minutes past its last holder and stopped with the session;
 * a start that failed stays failed until the project's next root run, so one
 * task waits on a dead start once.
 *
 * An entry that does not validate is skipped with a warning the resolving
 * run shows in its transcript. No project-level `mcp.json` is read: a checked-in file that spawns processes needs a trust prompt first.
 */
import {
  Duration,
  Effect,
  Equal,
  FileSystem,
  Hash,
  Option,
  RcMap,
  Schema,
  Semaphore,
  type Scope,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import {
  envDigest,
  mcpPluginId,
  parseMcpServers,
  type McpServerConfig,
} from '@common/plugins/mcpServers';
import { readJsonFile } from '@common/plugins/pluginManifest';
import type { LoadablePlugin } from '@common/plugins/pluginTrust';
import { mcpServerOfToolName } from '@shared/tools/toolDisplayName';
import { sha256 } from '@utils/core/idHash';
import {
  entriesOf,
  type HeldPlugins,
  type HeldServer,
} from '@tools/catalogEntries';

import type { LoadedPluginTools } from './mcpServer';

const McpConfigFileSchema = Schema.Struct({
  mcpServers: Schema.Record(Schema.String, Schema.Unknown),
});

/**
 * The config file's servers and the warnings its invalid entries raise, or
 * `null` when the file does not exist. An unreadable file, invalid JSON or a
 * wrong shape is one warning and no servers. The Plugins page lists them
 * read-only from here, and the CLI warns of a broken file at startup.
 */
export const readMcpConfig: (
  file: string,
) => Effect.Effect<
  ReturnType<typeof parseMcpServers> | null,
  never,
  FileSystem.FileSystem
> = Effect.fn('readMcpConfig')(
  function* (file: string) {
    const config = yield* readJsonFile(file, McpConfigFileSchema);
    if (config === undefined) return null;
    return parseMcpServers(file, config.mcpServers);
  },
  Effect.catch((error) =>
    Effect.succeed({ servers: [], warnings: [error.message] }),
  ),
);

/**
 * One MCP server as a plugin: its tools are known only once it is up, so a
 * run that names it holds it by its revision in its project's catalog,
 * whose steps offer its tools while the run holds them.
 */
interface McpServerPlugin {
  /** `mcp:<server>`, or the installed plugin's id. */
  readonly id: string;
  /**
   * The digest of its spec (name, command, args, env names, cwd; or name,
   * address, header names) and of a keyed digest of its env or header
   * values, which its offered tools record: a changed one is a new
   * connection beside the open ones. The key is per install, so the revision
   * reveals nothing about the values.
   */
  readonly revision: string;
  readonly config: McpServerConfig;
}

/** The configured servers a run's declared tool names reach, read fresh at
 *  each resolution, and the configuration problems the read found. */
export type PluginLoader = (declared: readonly string[]) => Effect.Effect<{
  readonly plugins: readonly McpServerPlugin[];
  readonly warnings: readonly string[];
}>;

/**
 * An installed plugin a step loads while it is enabled and trusted: its MCP
 * servers, if any, whose tools the catalog contributes under its one id and every
 * tool-use run is offered, and the plugin as read, whose
 * skills the step lists. Its servers are held under its trust digest
 * (`source.trust.digest`), which changes exactly when what it would start
 * or ship does, and so replaces them.
 */
interface InstalledToolPlugin {
  readonly id: string;
  readonly servers: readonly McpServerPlugin[];
  readonly source: LoadablePlugin;
}

/**
 * The installed plugins that load now, read at each step, each with the
 * servers it starts (none for one that ships only skills), and why each
 * enabled one that does not load is held back.
 */
export type InstalledToolReader = Effect.Effect<{
  readonly plugins: readonly InstalledToolPlugin[];
  readonly warnings: readonly string[];
}>;

/**
 * The plugin one server is, its env or headers digested under `key`: a configured
 * server is its own plugin `mcp:<server>`; an installed plugin's servers go
 * under that plugin's `id`.
 */
export function mcpPlugin(
  config: McpServerConfig,
  key: string,
  id = mcpPluginId(config.name),
): McpServerPlugin {
  // These bytes are every MCP tool's recorded identity: keep them.
  const identity =
    config.type === 'http'
      ? {
          spec: {
            name: config.name,
            url: config.url,
            headerNames: Object.keys(config.headers).toSorted(),
          },
          headers: envDigest(key, config.headers),
        }
      : {
          spec: {
            name: config.name,
            command: config.command,
            args: [...config.args],
            envKeys: Object.keys(config.env).toSorted(),
            ...(config.cwd === undefined ? {} : { cwd: config.cwd }),
          },
          env: envDigest(key, config.env),
        };
  return { id, revision: sha256(identity), config };
}

/** The loader over the MCP config file at `file`, read through `fs`, with
 *  env values digested under the key `revisionKey` reads,
 *  read only when a run declares an MCP tool. */
export const mcpPluginLoader =
  (
    fs: FileSystem.FileSystem,
    file: string,
    revisionKey: Effect.Effect<string, Error>,
  ): PluginLoader =>
  (declared) =>
    Effect.gen(function* () {
      const wanted = new Set(
        declared.flatMap((name) => mcpServerOfToolName(name) ?? []),
      );
      if (wanted.size === 0) return { plugins: [], warnings: [] };
      const config = yield* readMcpConfig(file).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
      );
      if (config === null)
        return {
          plugins: [],
          warnings: [
            `The run declares MCP tools, but ${file} does not exist; no MCP server is configured.`,
          ],
        };
      const key = yield* revisionKey;
      return {
        plugins: config.servers
          .filter((server) => wanted.has(server.name))
          .map((server) => mcpPlugin(server, key)),
        warnings: config.warnings,
      };
    }).pipe(
      Effect.catch((error) =>
        Effect.succeed({ plugins: [], warnings: [error.message] }),
      ),
    );

/** A project's server pool. */
export interface ProjectServers {
  /** A server of `plugin` (of the installed plugin with trust digest `load`,
   *  if any), for the caller's scope: its tools as entries under the
   *  plugin's id and recorded revision, or why it has none. */
  readonly holdServer: (
    plugin: McpServerPlugin,
    load?: string,
  ) => Effect.Effect<HeldServer, never, Scope.Scope>;
  /** At a run's start (a root run first evicts failed starts): hold the
   *  configured MCP servers `declared` names. */
  readonly hold: (
    declared: readonly string[],
    root: boolean,
  ) => Effect.Effect<HeldPlugins, never, Scope.Scope>;
}

/** One connected MCP server, equal by its plugin's id and revision and the
 *  installed plugin's load key ('' if configured): a changed one is a new
 *  connection beside the open ones. */
class ServerKey implements Equal.Equal {
  readonly id: string;
  readonly plugin: McpServerPlugin;

  constructor(plugin: McpServerPlugin, load: string) {
    this.plugin = plugin;
    this.id = sha256([plugin.id, plugin.revision, load]);
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof ServerKey && that.id === this.id;
  }

  [Hash.symbol](): number {
    return Hash.string(this.id);
  }
}

/** How long an MCP server no run or step holds stays up for the next: long
 *  enough to read an answer before replying. In the service, a session left
 *  idle closes sooner (its configured idle timeout), and a session's close
 *  always stops its servers. */
const SERVER_IDLE = Duration.minutes(30);

/** The project's server pool, in the caller's scope (the session's). */
export const projectServers = Effect.fnUntraced(function* (
  spawner: ChildProcessSpawner['Service'],
  loader: PluginLoader,
) {
  const pool = yield* Effect.scope;
  // A server outlives its last holder by `SERVER_IDLE`, so the project's
  // next run (a chat's next message) reuses the process and its state; a
  // superseded key's process stops once that idle time passes, and the
  // session's close stops every one. One whose process exits leaves the
  // pool, so the next holder starts it again.
  const servers: RcMap.RcMap<ServerKey, LoadedPluginTools> = yield* RcMap.make({
    lookup: (key: ServerKey) =>
      // The MCP client and its protocol schemas load with the first server.
      Effect.promise(() => import('./mcpServer.js')).pipe(
        Effect.flatMap(({ acquireMcpServer }) =>
          acquireMcpServer(key.plugin.config),
        ),
        Effect.provideService(ChildProcessSpawner, spawner),
        Effect.tap(({ exited = Effect.never }) =>
          // Forked again in the pool's scope: the eviction can close the
          // entry's, which waits for the fibers in it.
          exited.pipe(
            Effect.andThen(Effect.forkIn(RcMap.invalidate(servers, key), pool)),
            Effect.forkScoped,
          ),
        ),
      ),
    idleTimeToLive: SERVER_IDLE,
  });
  // Servers that did not start stay failed until the next root run starts
  // (`hold`): no step, and no subagent of the task, waits on a dead start
  // twice.
  const failed = new Map<string, ServerKey>();
  const eviction = yield* Semaphore.make(1);
  const retryFailed = eviction.withPermit(
    Effect.gen(function* () {
      for (const key of [...failed.values()]) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            // Hold the checked generation through invalidation so its idle
            // timer cannot replace it while another caller starts a server.
            const entry = yield* RcMap.getOption(servers, key);
            if (Option.getOrUndefined(entry)?.failure !== undefined)
              yield* RcMap.invalidate(servers, key);
          }),
        );
        if (failed.get(key.id) === key) failed.delete(key.id);
      }
    }),
  );
  const holdServer: ProjectServers['holdServer'] = (plugin, load = '') =>
    Effect.gen(function* () {
      const key = new ServerKey(plugin, load);
      const { tools, failure } = yield* RcMap.get(servers, key);
      if (failure !== undefined) failed.set(key.id, key);
      return {
        failure,
        entries: entriesOf(plugin.id, tools.values(), plugin.revision),
      };
    });
  const hold: ProjectServers['hold'] = Effect.fn('ToolCatalog.hold')(
    function* (declared, root) {
      if (root) yield* retryFailed;
      const read = yield* loader(declared);
      const held = yield* Effect.forEach(
        read.plugins,
        (plugin) =>
          Effect.map(
            holdServer(plugin),
            (server) => [plugin.id, server] as const,
          ),
        { concurrency: 'unbounded' },
      );
      return { warnings: read.warnings, loaded: new Map(held) };
    },
  );
  return { holdServer, hold } satisfies ProjectServers;
});
