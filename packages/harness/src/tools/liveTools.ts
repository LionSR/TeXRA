/**
 * The tool catalog: every tool some plugin contributes, the services its
 * plugins' layers serve, and the MCP server processes it runs, each held
 * for exactly as long as something uses it.
 *
 * - **Built-in plugins** (the listed `ToolTable`'s) are on while their
 *   switch is (one with no switch always is). A switch flipped in any
 *   process sharing the `AppState` reaches the catalog at once
 *   (`AppState.changes`), not only at a run's next step. A plugin's
 *   `processLayer` is up, once per process, while it is on or a step uses it.
 * - **Native plugins** (an installed plugin's `harness.mjs`) are loaded
 *   once per process, at the first read of the table (a step's or a
 *   launch's), from the installed plugins enabled and trusted then: each is
 *   imported, its process layer brought up and held for the life of the
 *   process, and the table they make with the listed ones published
 *   (`live`). Trusting, enabling, disabling or editing one later takes
 *   effect at the next process start. One whose import, value, layer or
 *   place in the table fails is withheld, and every step says why.
 * - **A session's catalog** (`session`, built by `sessionTools`: one per
 *   project, in that session's scope) owns the project's plugin layers and
 *   MCP servers, and pins each step's tools, the only place a run's tools
 *   change.
 *
 * Every resource is an entry of an `RcMap` in its lifetime's scope.
 */
import {
  Context,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Latch,
  Layer,
  Path,
  RcMap,
  Schedule,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { HttpClient } from 'effect/http';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';

import { revisionKey } from '@common/plugins/mcpServers';
import {
  installedPluginId,
  readInstalledPluginLoad,
} from '@common/plugins/pluginTrust';
import { withLogChannel } from '@logger/effectLog';
import { AppSignals } from '@shared/appSignals';
import { AppState } from '@shared/config/settings';
import type { PluginContext } from '@platform/processRuntime';
import { entriesOf } from '@tools/catalogEntries';
import {
  buildPluginLayer,
  follow,
  holdNatives,
  LayerKey,
  sessionTools,
  type SessionTools,
  type ProcessCatalog,
} from '@tools/sessionTools';
import {
  importNatives,
  type NativeCode,
  notLoaded,
} from '@tools/nativePlugins';
import {
  switchedOff,
  ToolCatalog,
  type ToolCatalogShape,
  ToolRegistry,
  withNatives,
  type PluginLayerServices,
  type ToolTable,
} from '@tools/toolTable';
import {
  mcpPlugin,
  mcpPluginLoader,
  projectServers,
} from '@tools/mcp/mcpConfig';
import {
  DISABLED_TOOLS_KEY,
  setToolEnabled,
} from '@shared/state/disabledTools';
import { cachedOnSuccess } from '@utils/core/cachedOnSuccess';
import { toErrorMessage } from '@utils/errors/errorMessage';

/** A switch apply's backoff: 200 ms doubling, over six retries. */
const SWITCH_READ = Schedule.exponential('200 millis');

/** The owner's catalog's identifier: what the process's owner requires. */
export interface ToolCatalogOwner {
  readonly _: unique symbol;
}

/** The catalog the process's owner runs on: the host's reads, with each
 *  session's catalog.
 *  `toolCatalogLayer` serves one object under both keys. */
export const ToolCatalogOwner = Context.Service<
  ToolCatalogOwner,
  ToolCatalogShape & {
    /** A session's catalog, in the caller's scope (the session's). */
    readonly session: Effect.Effect<
      SessionTools,
      never,
      Scope.Scope | SubscriptionAccounts | HttpClient.HttpClient
    >;
  }
>('@texra-ai/worldline/tools/ToolCatalogOwner');

/**
 * The catalog over `table`, the listed plugins', served with it as the
 * `ToolRegistry` a reader outside any run reads: the MCP servers of
 * `mcpConfigPath` a run's declared tools name, and the installed plugins as
 * each step reads them (their native plugins loaded once, at the first
 * read), whose native code is loaded as `native` says. `AppState` holds the switches, the plugin install record and the key
 * MCP env values are digested under.
 */
export const toolCatalogLayer = (
  table: ToolTable,
  mcpConfigPath: string,
  native: NativeCode,
): Layer.Layer<
  ToolCatalog | ToolCatalogOwner | ToolRegistry,
  never,
  Exclude<PluginLayerServices, ToolCatalog>
> => {
  const listed = [...table.entries.values()];
  const catalog = Layer.effectContext(
    Effect.gen(function* () {
      // What a process layer is built over, beside this catalog: exactly
      // these services, never the build's scope with them.
      const process = Context.pick(
        FileSystem.FileSystem,
        Path.Path,
        ChildProcessSpawner,
        AppState,
        AppSignals,
      )(yield* Effect.context<Exclude<PluginLayerServices, ToolCatalog>>());
      const fs = Context.get(process, FileSystem.FileSystem);
      const state = Context.get(process, AppState);
      // Before the first read of the switches, every switched plugin is off.
      const on = yield* SubscriptionRef.make(
        listed.filter(({ toggle }) => toggle === undefined),
      );
      // The switches as they stand, then again on each change to them,
      // written here or by another process, off the build: a store not
      // readable yet fails no process. A failed read changes nothing, so
      // what is off stays off; it is tried again with a bounded backoff,
      // and a change it still misses is logged.
      yield* state.changes([DISABLED_TOOLS_KEY.key]).pipe(
        Stream.runForEach(() =>
          switchedOff(table, state).pipe(
            Effect.retry({ schedule: SWITCH_READ, times: 6 }),
            Effect.flatMap((off) =>
              SubscriptionRef.set(
                on,
                listed.filter(({ id }) => !off.has(id)),
              ),
            ),
            Effect.catchCause((cause) =>
              Effect.logError(
                `Tool switches were not applied to the catalog after seven tries; the plugins they switch stay as they were (off, before the first read) until the switches change again: ${toErrorMessage(cause)}`,
              ),
            ),
          ),
        ),
        Effect.forkScoped,
      );
      const enabled = SubscriptionRef.changes(on);
      // The configured servers' key: resolved once per process, on the
      // first run that declares an MCP tool. A failed read is not kept: the
      // next run that needs it reads again, so one transient store fault
      // does not stop every server.
      const envKey = yield* revisionKey.pipe(
        Effect.provideService(AppState, state),
        Effect.tapError((error) =>
          Effect.logWarning(
            `The MCP revision key could not be read; no MCP server starts until it can: ${error.message}`,
          ).pipe(withLogChannel('mcp')),
        ),
        cachedOnSuccess,
      );
      // The installed plugins a step loads: the enabled, trusted ones, and
      // why each other enabled one loads nothing or leaves a program file
      // out. One that ships only skills or programs loads with no servers.
      const installed = Effect.gen(function* () {
        const { loadable, withheld } = yield* Effect.provide(
          readInstalledPluginLoad,
          process,
        );
        return {
          plugins: loadable.map((source) => {
            const id = installedPluginId(source.record.name);
            return {
              id,
              servers: source.plugin.mcpServers.map((server) =>
                mcpPlugin(server, source.envKey, id),
              ),
              source,
            };
          }),
          warnings: [
            ...withheld.map(({ reason }) => reason),
            ...loadable.flatMap(({ plugin }) => [
              ...plugin.warnings,
              ...plugin.programs.refused,
            ]),
          ],
        };
      });
      const live = yield* SubscriptionRef.make(table);
      // Close the loader, then the map, then the copies. Even a layer
      // still borrowed at shutdown can read its files in its finalizer.
      const nativeScope = yield* Scope.fork(yield* Effect.scope);
      // A process layer may read this catalog.
      const processLayers: RcMap.RcMap<LayerKey, PluginContext> =
        yield* RcMap.make({
          lookup: (key: LayerKey) =>
            buildPluginLayer(key, key.plugin.processLayer).pipe(
              Effect.provideContext(served),
              Effect.provide(process),
            ),
        });
      // Only the process can stop the load. Even if every reader cancels,
      // later readers join the same fiber and import nothing twice.
      const firstRead = yield* Latch.make();
      const loading = yield* Effect.forkScoped(
        Effect.gen(function* () {
          yield* firstRead.await;
          const found = yield* installed;
          const imported = yield* importNatives(
            found.plugins.map(({ source }) => source),
            native,
          ).pipe(Scope.provide(nativeScope));
          const [holds, failed] = yield* holdNatives(
            imported.loaded,
            'processLayer',
            processLayers,
          ).pipe(Scope.provide(nativeScope));
          const { table: loaded, withheld } = withNatives(
            table,
            holds.map(({ native }) => native),
          );
          const warnings = [
            ...imported.failed,
            ...failed,
            ...withheld.map(({ native, reason }) =>
              notLoaded(native.plugin.id, reason),
            ),
          ];
          // Keep the accepted plugins for this process. A rejected plugin's
          // finalizer must not prevent the others from loading.
          const accepted = new Set(loaded.natives);
          for (const { native, hold } of holds) {
            if (hold === undefined || accepted.has(native)) continue;
            const closed = yield* Effect.exit(Scope.close(hold, Exit.void));
            if (Exit.isFailure(closed))
              warnings.push(
                notLoaded(
                  native.plugin.id,
                  'releasing its services failed',
                  closed.cause,
                ),
              );
          }
          yield* SubscriptionRef.set(live, loaded);
          return {
            table: loaded,
            warnings: warnings.map(({ message }) => message),
          };
        }),
      );
      const natives = Effect.andThen(firstRead.open, Fiber.join(loading));
      const shared: ProcessCatalog = {
        builtIns: listed.map((plugin) => ({
          plugin,
          entries: entriesOf(plugin.id, plugin.tools ?? []),
        })),
        sessionPlugins: Stream.zipLatestWith(
          enabled,
          SubscriptionRef.changes(live),
          (builtIns, { natives }) => [
            ...builtIns,
            ...natives.map(({ plugin }) => plugin),
          ],
        ),
        read: Effect.zipWith(
          installed,
          natives,
          (found, loaded) => ({
            installed: found,
            table: loaded.table,
            warnings: [...found.warnings, ...loaded.warnings],
          }),
          { concurrent: true },
        ),
        table: Effect.map(natives, ({ table }) => table),
        processLayers,
        servers: projectServers(
          Context.get(process, ChildProcessSpawner),
          mcpPluginLoader(fs, mcpConfigPath, envKey),
        ),
      };
      const processServices = (id: string) =>
        Effect.flatMap(SubscriptionRef.get(live), (now) => {
          const plugin = now.entries.get(id);
          return plugin === undefined
            ? Effect.succeedNone
            : RcMap.getOption(processLayers, new LayerKey(plugin));
        });
      const service: typeof ToolCatalogOwner.Service = {
        processServices,
        enabled,
        disabled: switchedOff(table, state),
        setEnabled: (id, enabled) =>
          (table.entries.get(id)?.toggle === undefined
            ? Effect.logWarning(`Plugin ${id} has no switch; nothing written.`)
            : setToolEnabled(state, id, enabled)
          ).pipe(withLogChannel('toolAvailability')),
        session: sessionTools(shared),
      };
      // One object under both keys; a host reads the narrow one.
      const served = Context.make(ToolCatalogOwner, service).pipe(
        Context.add(ToolCatalog, service),
      );
      // The loader already holds the native process layers. Only the
      // listed plugins follow the switches here.
      yield* follow(enabled, 'processLayer', processLayers);
      return served;
    }),
  );
  return catalog.pipe(Layer.provideMerge(Layer.succeed(ToolRegistry)(table)));
};
