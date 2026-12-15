/**
 * The tool catalog: every tool some plugin contributes, the services its
 * plugins' layers serve, and the MCP server processes it runs, each held
 * for exactly as long as something uses it.
 *
 * - **Built-in plugins** (the listed `ToolTable`'s) are on while their
 *   switch is (one with no switch always is); the switches reach the
 *   catalog as a stream. A plugin's `processLayer` is up, once per process,
 *   while it is on or a step uses it.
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
  Result,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';

import type { PluginError } from '@common/plugins/pluginManifest';
import { withLogChannel } from '@logger/effectLog';
import { AppSignals } from '@platform/appSignals';
import { AppState } from '@platform/interfaces';
import type { PluginContext } from '@platform/processRuntime';
import { entriesOf } from '@tools/catalogEntries';
import {
  buildPluginLayer,
  follow,
  LayerKey,
  sessionTools,
  type SessionTools,
  type ProcessCatalog,
} from '@tools/sessionTools';
import { importNatives, notLoaded } from '@tools/nativePlugins';
import {
  ToolCatalog,
  type ToolCatalogShape,
  ToolRegistry,
  withNatives,
  type NativePlugin,
  type PluginLayerServices,
  type ToolTable,
} from '@tools/toolTable';
import {
  projectServers,
  type InstalledToolReader,
  type PluginLoader,
} from '@tools/mcp/mcpConfig';
import { readDisabledTools, setToolEnabled } from '@shared/state/disabledTools';
import { ensureError } from '@utils/errors/errorMessage';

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
      Scope.Scope | SubscriptionAccounts
    >;
  }
>('@texra-ai/worldline/tools/ToolCatalogOwner');

/**
 * The catalog over `table`, the listed plugins', served with it as the
 * `ToolRegistry` a reader outside any run reads: the configured MCP servers
 * `loader` reads for a run's declared tools, the installed plugins
 * `installed` reads at each step (their native plugins loaded once, at the
 * first read), the directory this process copies the native code it loads
 * under (`nativeCopies`), and the `switches` as they stand and on each
 * change (the ids held off; before the first, every switched plugin is
 * off).
 */
export const toolCatalogLayer = (
  table: ToolTable,
  {
    loader: servers,
    installed,
    nativeCopies,
    switches,
  }: {
    readonly loader: PluginLoader;
    readonly installed: InstalledToolReader;
    readonly nativeCopies: string;
    readonly switches: Stream.Stream<ReadonlySet<string>>;
  },
): Layer.Layer<
  ToolCatalog | ToolCatalogOwner | ToolRegistry,
  never,
  Exclude<PluginLayerServices, ToolCatalog>
> => {
  const builtIn = [...table.entries.values()].map((plugin) => ({
    plugin,
    entries: entriesOf(plugin.id, plugin.tools ?? []),
  }));
  // A stored id only switches a plugin that declares a switch.
  const enabledBuiltIns = (off: ReadonlySet<string>) =>
    builtIn.filter(
      ({ plugin }) => plugin.toggle === undefined || !off.has(plugin.id),
    );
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
      const on = yield* SubscriptionRef.make(
        enabledBuiltIns(new Set(table.entries.keys())),
      );
      yield* Stream.runForEach(switches, (off) =>
        SubscriptionRef.set(on, enabledBuiltIns(off)),
      ).pipe(Effect.forkScoped);
      const enabled = Stream.map(SubscriptionRef.changes(on), (listed) =>
        listed.map(({ plugin }) => plugin),
      );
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
      // `native`'s process layer up, held in its own scope of this
      // catalog's, or why it did not come up.
      const upFor = (
        native: NativePlugin,
      ): Effect.Effect<
        Result.Result<
          { readonly native: NativePlugin; readonly hold: Scope.Closeable },
          PluginError
        >
      > =>
        Effect.gen(function* () {
          const hold = yield* Scope.fork(nativeScope);
          if (native.plugin.processLayer === undefined)
            return Result.succeed({ native, hold });
          const up = yield* RcMap.get(
            processLayers,
            new LayerKey(native.plugin),
          ).pipe(
            Scope.provide(hold),
            Effect.catchDefect(Effect.fail),
            Effect.result,
          );
          if (Result.isSuccess(up)) return Result.succeed({ native, hold });
          yield* Scope.close(hold, Exit.void);
          return Result.fail(
            notLoaded(
              native.plugin.id,
              `its services did not come up: ${ensureError(up.failure).message}`,
            ),
          );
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
            nativeCopies,
          ).pipe(Scope.provide(nativeScope));
          const up = yield* Effect.forEach(imported.loaded, upFor, {
            concurrency: 'unbounded',
          });
          const held = up
            .filter(Result.isSuccess)
            .map(({ success }) => success);
          const composed = withNatives(
            table,
            held.map(({ native }) => native),
          );
          const withheld = new Set(
            composed.withheld.map(({ native }) => native),
          );
          yield* Effect.forEach(
            held.filter(({ native }) => withheld.has(native)),
            ({ hold }) => Scope.close(hold, Exit.void),
            { discard: true },
          );
          yield* SubscriptionRef.set(live, composed.table);
          return {
            table: composed.table,
            warnings: [
              ...imported.failed,
              ...up.filter(Result.isFailure).map(({ failure }) => failure),
              ...composed.withheld.map(({ native, reason }) =>
                notLoaded(native.plugin.id, reason),
              ),
            ].map(({ message }) => message),
          };
        }),
      );
      const natives = Effect.andThen(firstRead.open, Fiber.join(loading));
      const shared: ProcessCatalog = {
        enabledBuiltIns,
        sessionPlugins: Stream.zipLatestWith(
          enabled,
          SubscriptionRef.changes(live),
          (listed, { natives }) => [
            ...listed,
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
          servers,
        ),
      };
      const processServices = (id: string) =>
        Effect.flatMap(SubscriptionRef.get(live), (now) => {
          const plugin = now.entries.get(id);
          return plugin === undefined
            ? Effect.succeedNone
            : RcMap.getOption(processLayers, new LayerKey(plugin));
        });
      const state = Context.get(process, AppState);
      const service: typeof ToolCatalogOwner.Service = {
        processServices,
        disabled: readDisabledTools(state),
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
