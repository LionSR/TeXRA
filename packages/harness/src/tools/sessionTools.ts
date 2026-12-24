/**
 * One project's side of the tool catalog (`ToolCatalog`), in its
 * session's scope: each plugin's `sessionLayer` (up while the
 * plugin is on or loaded, a step or external turn uses it or `PluginHold`
 * holds it) and its MCP servers, kept 30 minutes past their last holder and
 * never past the session's close; none is shared across projects. A step
 * (`pin`) reads the switches and the installed plugins once, with the native
 * plugins this process loaded, and builds its tools from that read alone, so
 * a run's tools change only there. Each resource is an `RcMap` entry: one build per
 * key, stopped by its last release, at once. A plugin's layers are keyed by
 * its id (`LayerKey`): a process loads one value per plugin. An interrupted build is
 * dropped; a failed one answers its failure to every holder until its last
 * release. An MCP server's failed start is held as a value instead, so the
 * project's next root run can retry it (`projectServers`).
 */
import {
  Context,
  Effect,
  Equal,
  Exit,
  Hash,
  Layer,
  RcMap,
  Scope,
  Stream,
} from 'effect';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';

import type { LoadablePlugin } from '@common/plugins/pluginTrust';
import { withLogChannel } from '@logger/effectLog';
import { scriptModuleSpecifier } from '@shared/schemas';
import { sha256 } from '@utils/core/idHash';
import type { PluginContext } from '@platform/processRuntime';
import {
  entriesOf,
  mergeEntries,
  type HeldPlugins,
  type ToolEntry,
} from '@tools/catalogEntries';
import { notLoaded } from '@tools/nativePlugins';
import type { Plugin } from '@tools/plugins';
import {
  PluginHold,
  type NativePlugin,
  type ToolTable,
} from '@tools/toolTable';
import type { InstalledToolReader, ProjectServers } from '@tools/mcp/mcpConfig';

/** What one step pinned: its tools and the plugins they come from. */
export interface ToolStep {
  /** Every tool the step may offer, by name. */
  readonly entries: ReadonlyMap<string, ToolEntry>;
  /** The built-in plugins on as the step read the switches, in list order,
   *  then the native plugins it loaded: the step reads their programs and
   *  prompt sections. */
  readonly plugins: readonly Plugin[];
  /** The modules its scripts may import, source by specifier: each of the
   *  on built-in and loaded native plugins' `scriptModules` as
   *  `builtIn:<name>`, and each program of the installed plugins it loaded
   *  as `<plugin>:<name>`. The programs its scripts may start are those
   *  modules that declare themselves programs. The step adds the programs
   *  its project's agent wrote for itself. */
  readonly modules: {
    readonly [specifier: string]: {
      readonly source: string;
      /** The supplying plugin's module and program revision. */
      readonly revision: string;
    };
  };
  /** The installed plugins the step loaded, by id, as read (those that ship
   *  only skills included): its installed skills' source. */
  readonly installed: ReadonlyMap<string, LoadablePlugin>;
  /** Why an installed plugin, its native entry, one of its servers or an
   *  owner whose tool name another owner holds offers no tools. */
  readonly warnings: readonly string[];
  /** The process and session services of the plugins in `used` that the
   *  step found on, built if down, for the caller's scope. */
  readonly services: (
    used: ReadonlySet<string>,
  ) => Effect.Effect<PluginContext, never, Scope.Scope>;
}

/** One session's (one project's) side of the catalog. */
export interface SessionTools {
  /** Borrow one plugin's process and session layers for the caller's scope. */
  readonly services: (
    plugin: Plugin,
  ) => Effect.Effect<PluginContext, never, Scope.Scope>;
  /** Read the switches (`off`: the plugins switched off) and the
   *  installed plugins, and pin the tools that read gives,
   *  with the run's `held` servers' tools, for the caller's scope. */
  readonly pin: <E>(
    off: Effect.Effect<ReadonlySet<string>, E>,
    held?: HeldPlugins,
  ) => Effect.Effect<ToolStep, E, Scope.Scope>;
  /** The plugin table: the listed plugins and the native ones this
   *  process loaded. A launch reads its `ToolRegistry` here. */
  readonly table: Effect.Effect<ToolTable>;
  readonly hold: ProjectServers['hold'];
}

/** The installed plugins as one read found them, with the table the
 *  listed plugins and their native plugins make. */
interface CatalogRead {
  readonly installed: Effect.Success<InstalledToolReader>;
  readonly table: ToolTable;
  /** Why an installed plugin, or its native entry, is not loaded. */
  readonly warnings: readonly string[];
}

/** The process side every session's catalog reads. */
export interface ProcessCatalog {
  /** The built-ins in list order, with their entries digested once. */
  readonly builtIns: readonly {
    readonly plugin: Plugin;
    readonly entries: ReadonlyMap<string, ToolEntry>;
  }[];
  /** A session holds the enabled built-ins and, once loaded, the native plugins. */
  readonly sessionPlugins: Stream.Stream<readonly Plugin[]>;
  /** Read the installed plugins, with the table this process loaded
   *  (loading the native plugins at the first read) and why each native
   *  one it withheld is not loaded. */
  readonly read: Effect.Effect<CatalogRead>;
  /** The table this process loaded, loading it at the first read. */
  readonly table: Effect.Effect<ToolTable>;
  readonly processLayers: RcMap.RcMap<LayerKey, PluginContext>;
  /** A new server pool for a session's project, in the caller's scope. */
  readonly servers: Effect.Effect<
    ProjectServers,
    never,
    Scope.Scope | SubscriptionAccounts
  >;
}

/** The key a plugin's layers are kept under, with the plugin they are
 *  built from: two keys of one plugin id are equal. */
export class LayerKey implements Equal.Equal {
  readonly name: string;
  readonly plugin: Plugin;

  constructor(plugin: Plugin) {
    this.plugin = plugin;
    this.name = plugin.id;
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof LayerKey && that.name === this.name;
  }

  [Hash.symbol](): number {
    return Hash.string(this.name);
  }
}

/** What a step pins of its session. */
interface SessionResources {
  readonly layers: RcMap.RcMap<LayerKey, PluginContext>;
  readonly services: SessionTools['services'];
  readonly holdServer: ProjectServers['holdServer'];
}

/** The plugin layer kept under `key` built in the caller's scope, its
 *  coming up and going down logged where the use that caused it is. Asking
 *  for a key with no layer is a defect. */
export const buildPluginLayer = <R>(
  { name }: LayerKey,
  layer: Layer.Layer<never, never, R> | undefined,
): Effect.Effect<PluginContext, never, Scope.Scope | R> => {
  if (layer === undefined)
    return Effect.die(new Error(`Plugin ${name} has no such layer.`));
  return Effect.acquireRelease(
    Effect.logDebug(`Plugin ${name}: services up.`),
    () => Effect.logDebug(`Plugin ${name}: services down.`),
  ).pipe(
    Effect.andThen(Layer.build(layer)),

    withLogChannel('PluginLayers'),
  );
};

// Successive steps overlap. Keep only successful borrows in the owner's
// scope, or each new step would take over the previous step's failed entry.
const holdLayer = Effect.fnUntraced(function* (
  plugin: Plugin,
  layer: 'processLayer' | 'sessionLayer',
  layers: RcMap.RcMap<LayerKey, PluginContext>,
) {
  if (plugin[layer] === undefined) return;
  const hold = yield* Scope.fork(yield* Effect.scope);
  yield* RcMap.get(layers, new LayerKey(plugin)).pipe(
    Scope.provide(hold),
    Effect.onError(() => Scope.close(hold, Exit.void)),
  );
  return hold;
});

/**
 * Hold each plugin's layer while it is in the stream's latest list.
 * Take the new holds before releasing the old so a plugin in both lists
 * stays up. Release a failed hold at once so the next step can retry it.
 */
export const follow = (
  plugins: Stream.Stream<readonly Plugin[]>,
  layer: 'processLayer' | 'sessionLayer',
  layers: RcMap.RcMap<LayerKey, PluginContext>,
): Effect.Effect<void, never, Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    let standing: Scope.Closeable | undefined;
    yield* Stream.runForEach(plugins, (held) =>
      Effect.gen(function* () {
        const next = yield* Scope.fork(scope);
        yield* Effect.forEach(
          held,
          (plugin) =>
            holdLayer(plugin, layer, layers).pipe(
              Scope.provide(next),
              Effect.sandbox,
              Effect.ignore({
                log: 'Error',
                message: `Plugin ${plugin.id}'s services did not come up; the next step that uses them builds them again.`,
              }),
            ),
          { concurrency: 'unbounded', discard: true },
        );
        if (standing !== undefined) yield* Scope.close(standing, Exit.void);
        standing = next;
      }),
    );
  }).pipe(Effect.forkScoped, Effect.asVoid);

/** Keep the native layers that came up and report the others. A plugin
 *  interrupting its own startup fails just that plugin. Interrupting the
 *  caller itself still stops the wait. */
export const holdNatives = (
  natives: readonly NativePlugin[],
  layer: 'processLayer' | 'sessionLayer',
  layers: RcMap.RcMap<LayerKey, PluginContext>,
) =>
  Effect.partition(
    natives,
    Effect.fnUntraced(function* (native) {
      const up = yield* Effect.exit(holdLayer(native.plugin, layer, layers));
      if (Exit.isSuccess(up)) return { native, hold: up.value };
      const services = layer === 'processLayer' ? 'process' : 'session';
      return yield* notLoaded(
        native.plugin.id,
        `its ${services} services did not come up`,
        up.cause,
      );
    }),
    { concurrency: 'unbounded' },
  );

/** One step's pin over its session's resources. */
const pinStep = Effect.fn('sessionTools.pinStep')(function* <E>(
  shared: ProcessCatalog,
  session: SessionResources,
  off: Effect.Effect<ReadonlySet<string>, E>,
  held?: HeldPlugins,
): Effect.fn.Return<ToolStep, E, Scope.Scope> {
  const [offSet, read] = yield* Effect.all([off, shared.read], {
    concurrency: 'unbounded',
  });
  const builtIn = shared.builtIns.filter(
    ({ plugin }) => !offSet.has(plugin.id),
  );
  // Each native plugin's session layer up for the step before the step
  // offers anything of it; one whose layer does not come up is left out of
  // the step, which says why.
  const [up, failed] = yield* holdNatives(
    read.table.natives,
    'sessionLayer',
    session.layers,
  );
  const natives = up.map(({ native }) => native);
  const sources = [...builtIn, ...natives];
  const plugins = sources.map(({ plugin }) => plugin);
  // Each installed plugin's servers, started with this project's
  // variables, for the step's scope.
  const loads = yield* Effect.forEach(
    read.installed.plugins,
    ({ id, servers, source }) =>
      Effect.map(
        Effect.forEach(
          servers,
          (server) => session.holdServer(server, source.trust.digest),
          { concurrency: 'unbounded' },
        ),
        (held) => ({ id, held }),
      ),
    { concurrency: 'unbounded' },
  );
  // An installed plugin's tools go before a configured server's: a
  // child inheriting one keeps it when a configured server reuses the
  // name, and the configured one is refused loudly. Its native plugin's
  // tools go before its servers'.
  const merged = mergeEntries([
    ...builtIn.map(({ plugin, entries }) => [plugin.id, entries] as const),
    ...natives.map(
      ({ plugin: { id, tools = [] }, digest }) =>
        [id, entriesOf(id, tools, digest)] as const,
    ),
    ...loads.map(
      ({ id, held }) =>
        [id, new Map(held.flatMap(({ entries }) => [...entries]))] as const,
    ),
    ...[
      ...Map.groupBy(
        held?.entries ?? new Map<string, ToolEntry>(),
        ([, entry]) => entry.plugin,
      ),
    ].map(([owner, own]) => [owner, new Map(own)] as const),
  ]);
  const failures = loads.flatMap(({ held }) =>
    held.flatMap(({ failure }) => failure ?? []),
  );
  return {
    entries: merged.entries,
    plugins,
    modules: Object.fromEntries([
      ...sources.flatMap((entry) => {
        const { id, scriptModules } = entry.plugin;
        if (scriptModules === undefined) return [];
        // A native entry can return different code on the next start even
        // at the same trust digest. Include the modules, whose headers
        // hold their programs' grants.
        const revision = sha256({
          id,
          scriptModules,
          trust: 'digest' in entry ? entry.digest : undefined,
        });
        return Object.entries(scriptModules).map(
          ([name, source]) =>
            [scriptModuleSpecifier(name), { source, revision }] as const,
        );
      }),
      ...read.installed.plugins.flatMap(({ source: { plugin, trust } }) =>
        plugin.programs.loaded.map(
          ({ name, source }) =>
            [name, { source, revision: trust.digest }] as const,
        ),
      ),
    ]),
    installed: new Map(
      read.installed.plugins.map(({ id, source }) => [id, source]),
    ),
    warnings: [
      ...read.warnings,
      ...failed.map(({ message }) => message),
      ...failures,
      ...merged.warnings,
    ],
    services: (used) =>
      Effect.reduce(
        plugins.filter(({ id }) => used.has(id)),
        (): PluginContext => Context.empty(),
        (context, plugin) =>
          Effect.map(session.services(plugin), (services) =>
            Context.merge(context, services),
          ),
      ),
  };
});

/** One session's catalog over `shared`, in the caller's scope. */
export const sessionTools = Effect.fnUntraced(function* (
  shared: ProcessCatalog,
) {
  const scope = yield* Effect.scope;
  // A hold on one plugin's build, taken now, released when
  // `until` ends (or the session closes).
  const holdFor =
    (key: LayerKey) =>
    (until: Effect.Effect<void>): Effect.Effect<void> =>
      Effect.gen(function* () {
        const hold = yield* Scope.fork(scope);
        yield* RcMap.get(layers, key).pipe(Scope.provide(hold));
        yield* until.pipe(
          Effect.ensuring(Scope.close(hold, Exit.void)),
          Effect.forkIn(scope),
        );
      });
  const layers: RcMap.RcMap<LayerKey, PluginContext> = yield* RcMap.make({
    lookup: (key: LayerKey) =>
      buildPluginLayer(key, key.plugin.sessionLayer).pipe(
        Effect.provideService(PluginHold, holdFor(key)),
      ),
  });
  yield* follow(shared.sessionPlugins, 'sessionLayer', layers);
  const servers = yield* shared.servers;
  const services = Effect.fnUntraced(function* (plugin: Plugin) {
    const key = new LayerKey(plugin);
    const forProcess = plugin.processLayer
      ? yield* RcMap.get(shared.processLayers, key)
      : Context.empty();
    const forSession = plugin.sessionLayer
      ? yield* RcMap.get(layers, key)
      : Context.empty();
    return Context.merge(forProcess, forSession);
  });
  const resources = { layers, services, holdServer: servers.holdServer };
  return {
    services,
    pin: <E>(off: Effect.Effect<ReadonlySet<string>, E>, held?: HeldPlugins) =>
      pinStep(shared, resources, off, held),
    table: shared.table,
    hold: servers.hold,
  } satisfies SessionTools;
});
