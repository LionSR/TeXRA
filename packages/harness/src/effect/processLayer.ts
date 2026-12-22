/**
 * The process every host and embedder runs on: {@link processLayer}
 * composes the process services and the {@link Sessions} service over the
 * process's internal session map, so a host and an embedder open a root's
 * session the same way. `Sessions.layer` is an embedder's
 * composition of that process from its platform and plugins.
 */
import {
  Context,
  Effect,
  FileSystem,
  Function,
  Layer,
  type LogLevel,
  Path,
  ScopedCache,
  type ManagedRuntime,
} from 'effect';
import { FetchHttpClient, HttpClient } from 'effect/http';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';

import { PlanQuotas } from '@agent/runtime/modelAccess/planQuotas';
import type { RunServices } from '@agent/runtime/ToolServices';
import { LabelsRootRuns } from '@agent/runtime/sessionDescription';
import { nativeCopiesDir } from '@common/plugins/installedPlugins';
import { mcpConfigPathOf } from '@common/plugins/mcpServers';
import {
  globalAppStateLayer,
  processStoresLayer,
} from '@controllers/session/appStateStore';
import { globalDatabaseLayer } from '@controllers/session/globalDatabaseLayer';
import { projectDatabaseLayer } from '@controllers/session/projectDatabase';
import { projectRuns } from '@controllers/session/projectRuns';
import type { OpenOptions } from '@controllers/session/sessionOwners';
import {
  closeAllSessions,
  closeSession,
  openSession,
  SessionMap,
} from '@controllers/session/sessionLayer';
import { effectDiagnosticsLayer } from '@logger/effectDiagnostics';
import { AppSignals } from '@platform/appSignals';
import { installProcessHttpDispatcher } from '@platform/defaults/longRunningModelTransport';
import {
  nodePlatformServices,
  workspaceEnvironmentLayer,
} from '@platform/defaults/nodeServices';
import { resolveGlobalStoragePath } from '@platform/defaults/workspaceStorage';
import { AppState } from '@platform/interfaces';
import { GlobalValues } from '@platform/processRuntime';
import { Secrets } from '@platform/secrets';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  type DatabaseOpenFailed,
  type DatabaseReadFailed,
  type GlobalDatabase,
  ProjectDatabases,
  type SessionOpenError,
} from '@shared/session/database';
import type { ProjectRun, ProjectRunQuery } from '@shared/session/sessionView';
import type { SettingsCatalog } from '@shared/state/stateSettings';
import { UsageLog } from '@shared/usageLog';
import { HostSkillSources } from '@skills/runtimeSkills';
import type { HostSkillOptions } from '@skills/skillSources';
import { ToolCatalogOwner } from '@tools/liveTools';
import { pluginCatalogLayer } from '@tools/pluginCatalog';
import type { Plugin } from '@tools/plugins';
import {
  seedDisabledToolDefaults,
  toolAvailabilityLayer,
} from '@tools/toolAvailability';
import {
  type ToolCatalog,
  ToolRegistry,
  toolTable,
  type ToolTable,
} from '@tools/toolTable';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { AppNamespace } from '@utils/system/appNamespace';

import { PluginsRefused } from './errors.js';
import { sessionOf } from './sessionPrograms.js';
import type { Composition, LocalSession } from './sessions.js';

/**
 * The process services a composition root runs on, the public name every
 * host writes against: what a run's program requires of the process
 * ({@link RunServices}) and `ToolCatalog`, the tool catalog each session's
 * steps pin their tools in. Every run and session of the process is provided
 * these; the {@link Sessions} above them is the composition root's alone
 * ({@link ProcessRuntime}).
 */
export type ProcessServices = RunServices | ToolCatalog;

/** What a composition root composes its process from: the app's plugins and
 *  skill sources and the host's own ports; what every host builds the same
 *  way (the global root's database and state store) has a default. */
export interface ProcessLayerOptions {
  /** The storage root this process opened (`WorkspaceRoots.storageRoot`). */
  readonly storageRoot: string;
  /** The config's catalog: the state stores key rows under its namespace. */
  readonly settings: SettingsCatalog;
  /**
   * The app's plugins, in order, `harnessBuiltins` among them (the harness
   * names no plugin of its own): the process serves them as `ToolRegistry`
   * and the tool catalog over it (`ToolCatalog`).
   */
  readonly plugins: readonly Plugin[];
  /** The process's store and the subscription accounts over it
   *  (`Secrets.layer`, `Secrets.announcing`). */
  readonly secrets: Layer.Layer<
    Secrets | SubscriptionAccounts,
    never,
    AppSignals
  >;
  /** The global application-state layer, acquired in this runtime's scope;
   *  absent, the one under the process's global storage root, seeded with
   *  the first-install tool switches. */
  readonly appState?: Layer.Layer<AppState, DatabaseOpenFailed, GlobalDatabase>;
  /** The dependency probes every tool gate and Tools dashboard read. Hosts
   *  leave it absent; only the repository's test kernel passes one, which
   *  starts no probe, so a suite does not see what the machine installed. */
  readonly toolAvailability?: typeof toolAvailabilityLayer;
  /** The host's usage layer owns its version-stamped sender and final drain,
   *  so this composition does not reach into telemetry. Absent,
   *  `UsageLog.disabled`: no usage is reported, as for an embedder, which
   *  has no version or editor of its own to stamp entries with. */
  readonly usageLog?: Layer.Layer<
    UsageLog,
    never,
    HttpClient.HttpClient | AppState
  >;
  /** The runtime's emission threshold for Effect diagnostics, from facts that
   *  cannot change mid-process: the surface (the extension's channel filters
   *  itself: `'Trace'`; the desktop's log file: `'Debug'`) or the CLI's
   *  `--quiet` / `--verbose`; no live setting changes it. Absent (an
   *  embedder), no logger, level or tracer is installed: its own decide. */
  readonly minimumLogLevel?: LogLevel.LogLevel;
  /** A single-project host's folder, whose `.env` its own reads see. */
  readonly workspace?: string;
  /** The host's skill sources; absent, the process discovers no skills. */
  readonly skills?: HostSkillOptions;
}

/** The Node standard-library services a process is built over
 *  (`nodePlatformServices` in a host; a suite may script the spawner). */
type NodeServices = FileSystem.FileSystem | Path.Path | ChildProcessSpawner;

/** The runtime a composition root makes over `processLayer`: the process
 *  services, and the `Sessions` that open and close its sessions. Its build
 *  cannot fail, so the root has already decided what a `PluginsRefused`
 *  means (a host with a fixed list, `Layer.orDie`). */
export type ProcessRuntime = ManagedRuntime.ManagedRuntime<
  ProcessServices | Sessions,
  never
>;

/**
 * `effect` over this runtime's services (a {@link ProcessRuntime}'s, or a
 * host runtime's that serves more), as a program rather than a run: a
 * composition root hands the process services to a program it must give away
 * (a shutdown handler, a host callback typed as an Effect) without
 * stepping through a Promise to get them. The services are the runtime's own
 * context, built once and cached there, so this is the same provision
 * `runPromise` would have made, minus the boundary.
 */
export function withProcessServices<A, E, R = ProcessServices | Sessions>(
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  effect: Effect.Effect<A, E, NoInfer<R>>,
): Effect.Effect<A, E> {
  return Effect.flatMap(runtime.contextEffect, (context) =>
    Effect.provide(effect, context),
  );
}

/** The process's sessions: one per workspace storage root, through its one
 *  session map. */
export class Sessions extends Context.Service<
  Sessions,
  {
    /** The session of `roots`, built now or the one already open; `options`
     *  decide its store. */
    readonly open: (
      roots: WorkspaceRoots,
      options?: OpenOptions,
    ) => Effect.Effect<LocalSession, SessionOpenError>;
    /**
     * Refuse new runs, stop the ones it owns, cascading, and wait for them
     * within the close budget; log the ones still live, flush, release.
     */
    readonly close: (roots: WorkspaceRoots) => Effect.Effect<void>;
    /** A process shutdown's close: every open session at once, under one
     *  deadline. */
    readonly closeAll: Effect.Effect<void>;
    /** The sessions open now. One still opening is left out: the read
     *  never waits on a store being opened. */
    readonly list: Effect.Effect<readonly LocalSession[]>;
    /** Top-level runs across projects, newest first. An open session
     *  answers from its live view. A store that cannot be read is logged
     *  and left out. A limit always includes every live match. */
    readonly projectRuns: (
      query?: ProjectRunQuery,
    ) => Effect.Effect<readonly ProjectRun[], DatabaseReadFailed>;
  }
>()('@texra-ai/worldline/Sessions') {
  /**
   * The Effect embedder's entry: compose the process from its platform and
   * its plugins (`harnessBuiltins` from `@texra-ai/worldline/builtins`, or a
   * list of the embedder's own beside them), and serve its sessions for
   * this layer's lifetime; the layer's release closes every session still
   * open. A list the harness cannot compose fails with
   * {@link PluginsRefused}, as {@link processLayer} says, and the
   * first-install tool switches are seeded into the platform's global
   * state. The harness logs with `Effect.log*` through the loggers, level
   * and tracer the embedder's program provides (`Logger.layer`,
   * `References.MinimumLogLevel`), and installs none of its own.
   *
   * Build it once per process, as any Effect layer is memoized: a second
   * live build that opens a root the first holds is refused at open, as a
   * second process is (the store is held exclusively).
   */
  static layer({
    platform,
    plugins,
    client,
    skills,
  }: Composition): Layer.Layer<Sessions, PluginsRefused> {
    return sessionsLayer({
      storageRoot: platform.roots.storageRoot,
      settings: platform.roots.config.catalog,
      plugins,
      skills,
      secrets: Secrets.layer(platform.secrets, client),
      appState: seeded(AppState.layer(platform.roots.globalState), plugins),
      // No logger of the harness's own: the embedder's logger layer,
      // level and tracer decide where the harness's lines go.
    }).pipe(Layer.provide(nodePlatformServices));
  }
}

/**
 * The process services a composition root runs on and the {@link Sessions}
 * opening, listing and closing its sessions (one per storage root), for a
 * `ManagedRuntime` the host disposes on shutdown. Disposal closes every open
 * session; a host whose resources must outlive them runs `Sessions.closeAll`
 * first.
 *
 * The host owns its process, so the model transport's dispatcher also
 * becomes the process's global one, and the rest of its HTTP traffic follows
 * the same proxy policy. An embedder's process (`Sessions.layer`) keeps its
 * own global dispatcher: its model traffic carries the transport anyway.
 *
 * A plugin list the harness cannot compose (the defects `toolTable`
 * refuses: an id that is not lowercase letters, digits and dashes, an id or
 * tool name listed twice, a switch on a plugin with no availability probe,
 * a `requires` naming a plugin not listed, two script modules of one name,
 * a program that is not one of its plugin's script modules) fails the build with {@link PluginsRefused} before
 * anything is built, so the error names the plugin rather than failing
 * the first session open. A global store the process builds itself is
 * seeded with the first-install tool switches; a store handed in is left as
 * it is. Every root run is labelled with a short title from the helper model
 * (its `run.description`): an extra model request per root run, counted in
 * the run's usage, which every host's run list shows.
 *
 * The filesystem, path and child-process spawner are a requirement, as the
 * model is: the root provides `nodePlatformServices`
 * (`@texra-ai/worldline/node`) once, and every session and run of the process
 * reads the files and starts the children that layer gives it.
 */
export function processLayer(
  options: ProcessLayerOptions,
): Layer.Layer<
  ProcessServices | Sessions,
  PluginsRefused,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner
> {
  // Labels are read from the runtime's own context, so they are merged
  // into this layer's output, not provided to the sessions' construction.
  return Layer.mergeAll(
    sessionsLayer(options),
    Layer.succeed(LabelsRootRuns)(true),
    Layer.effectDiscard(installProcessHttpDispatcher),
  );
}

/** The store, seeded with the first-install tool switches (opt-in plugins
 *  off) unless the user's list exists: as it is built, so before the tool
 *  catalog first reads the switches (an embedder's store has no change feed
 *  and is read once). A store that cannot be read or written is a platform
 *  defect. */
const seeded = (
  appState: NonNullable<ProcessLayerOptions['appState']>,
  plugins: ProcessLayerOptions['plugins'],
) =>
  appState.pipe(
    Layer.tap((context) =>
      seedDisabledToolDefaults(Context.get(context, AppState), plugins).pipe(
        Effect.orDie,
      ),
    ),
  );

/** The process services and the {@link SessionMap} (one session per storage
 *  root), which `processLayer` serves its `Sessions` over, with the
 *  catalog's owner its sessions take their tools from and the project stores
 *  its cold reads take; `processLayer`'s type serves none of them. The
 *  global state is the host's, or the process's own store, seeded. The table
 *  is the one that composition validated. The filesystem, path and
 *  child-process spawner are whoever builds the layer's, served on to every
 *  session and run. */
function processServicesLayer(
  options: ProcessLayerOptions,
  table: ToolTable,
): Layer.Layer<
  RunServices | ToolCatalog | ToolCatalogOwner | SessionMap | ProjectDatabases,
  never,
  NodeServices
> {
  const {
    storageRoot,
    settings,
    secrets,
    toolAvailability = toolAvailabilityLayer,
    usageLog = UsageLog.disabled,
    minimumLogLevel,
    workspace,
  } = options;
  const globalStorage = resolveGlobalStoragePath(storageRoot);
  const appState =
    options.appState ??
    seeded(globalAppStateLayer(globalStorage, settings), options.plugins);
  const catalog = pluginCatalogLayer(
    table,
    mcpConfigPathOf(storageRoot),
    nativeCopiesDir(globalStorage),
  );
  // Keep the global handle outside session `Layer.fresh`; open failure is fatal.
  const globalDatabase = globalDatabaseLayer(globalStorage).pipe(Layer.orDie);
  const services = Layer.mergeAll(
    secrets,
    catalog,
    // One record of the plans' quotas per process: a reply on one project's
    // run tells every project's reader.
    PlanQuotas.layer,
  ).pipe(
    Layer.provideMerge(appState.pipe(Layer.orDie)),
    Layer.provideMerge(AppSignals.layer),
  );
  return SessionMap.layer.pipe(
    Layer.provideMerge(processStoresLayer(settings)),
    Layer.provideMerge(projectDatabaseLayer),
    // The usage log's own lifetime: its sender and ticker run with this
    // runtime, its finalizer drains the queue while HTTP is up, and it is
    // ahead of `services` so HTTP reaches it.
    Layer.provideMerge(usageLog),
    // Its probes read the plugins' layers and the services below.
    Layer.provideMerge(toolAvailability),
    Layer.provideMerge(services),
    // The records' handle on the global storage root: one connection and
    // one change poll per process, outside the entry.
    Layer.provideMerge(globalDatabase),
    Layer.provideMerge(
      Layer.mergeAll(
        minimumLogLevel ? effectDiagnosticsLayer(minimumLogLevel) : Layer.empty,
        FetchHttpClient.layer,
        Layer.succeed(HttpClient.TracerPropagationEnabled)(false), // no run trace ids to third parties
        // The builder's filesystem, path and spawner, once per process.
        Layer.effectContext(
          Effect.map(
            Effect.context<NodeServices>(),
            Context.pick(FileSystem.FileSystem, Path.Path, ChildProcessSpawner),
          ),
        ),
        workspaceEnvironmentLayer(workspace),
        // The app's word for the store file and its variables.
        Layer.succeed(AppNamespace)(settings.namespace),
      ),
    ),
  );
}

function sessionsLayer(
  options: ProcessLayerOptions,
): Layer.Layer<ProcessServices | Sessions, PluginsRefused, NodeServices> {
  const sessions = (table: ToolTable) =>
    Layer.effect(
      Sessions,
      Effect.gen(function* () {
        const stores = Context.pick(
          SessionMap,
          GlobalValues,
          FileSystem.FileSystem,
          ProjectDatabases,
          ToolRegistry,
          AppNamespace,
        )(
          yield* Effect.context<
            ProcessServices | SessionMap | ProjectDatabases
          >(),
        );
        const map = Context.get(stores, SessionMap);
        const withMap = Effect.provideService(SessionMap, map);
        // A reopened root has a new context and therefore a new handle.
        const handle = Function.memoize(sessionOf);
        const closeAll = withMap(closeAllSessions);
        yield* Effect.addFinalizer(() => closeAll);
        return {
          open: (roots: WorkspaceRoots, options: OpenOptions = {}) =>
            Effect.map(withMap(openSession({ ...options, roots })), handle),
          close: (roots: WorkspaceRoots) => withMap(closeSession(roots)),
          closeAll,
          list: Effect.map(ScopedCache.values(map), (entries) =>
            entries.map(({ context }) => handle(context)),
          ),
          projectRuns: (query: ProjectRunQuery = {}) =>
            projectRuns(options.storageRoot, query).pipe(
              Effect.provideContext(stores),
            ),
        };
      }),
    ).pipe(
      Layer.provideMerge(processServicesLayer(options, table)),
      // Beneath every session the process builds, so its runs' steps list
      // what the hosts' settings pages list.
      Layer.provideMerge(
        options.skills === undefined
          ? Layer.empty
          : Layer.succeed(HostSkillSources)({
              resourcesPath: options.skills.resourcesPath,
              projectDataDirName: options.skills.projectDataDirName,
              pluginIds: options.plugins.map(({ id }) => id),
              additionalPaths: options.skills.additionalPaths ?? [],
            }),
      ),
    );
  return Layer.unwrap(
    Effect.try({
      try: () => toolTable(options.plugins),
      catch: (thrown) =>
        new PluginsRefused({ message: toErrorMessage(thrown) }),
    }).pipe(Effect.map(sessions)),
  );
}
