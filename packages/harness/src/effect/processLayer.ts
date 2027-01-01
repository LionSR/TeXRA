/** The process every host and embedder runs on. */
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

import { PlanQuotas } from '@model/planQuotas';
import type { RunServices } from '@tools/toolServices';
import { LabelsRootRuns } from '@agent/runtime/sessionDescription';
import { nativeCopiesDir } from '@common/plugins/installedPlugins';
import { mcpConfigPathOf } from '@common/plugins/mcpServers';
import { globalAppStateLayer } from '@controllers/session/appStateStore';
import { globalDatabaseLayer } from '@controllers/session/globalDatabaseLayer';
import { projectRuns } from '@controllers/session/projectRuns';
import type { OpenOptions } from '@controllers/session/sessionOwners';
import {
  closeAllSessions,
  closeSession,
  openSession,
  SessionMap,
} from '@controllers/session/sessionLayer';
import { effectDiagnosticsLayer } from '@logger/effectDiagnostics';
import { AppSignals } from '@shared/appSignals';
import { installProcessHttpDispatcher } from '@platform/defaults/longRunningModelTransport';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';
import { resolveGlobalStoragePath } from '@platform/defaults/workspaceStorage';
import { AppState } from '@shared/config/settings';
import { GlobalValues } from '@platform/processRuntime';
import { Secrets } from '@platform/secrets';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  type DatabaseReadFailed,
  GlobalDatabase,
  type SessionOpenError,
} from '@shared/session/database';
import type { ProjectRun, ProjectRunQuery } from '@shared/session/sessionView';
import { StoreDriver } from '@shared/session/storeDriver';
import type { SettingsCatalog } from '@shared/state/stateSettings';
import { UsageLog } from '@shared/usageLog';
import { HostSkillSources } from '@skills/runtimeSkills';
import type { HostSkillOptions } from '@skills/skillSources';
import { toolCatalogLayer, type ToolCatalogOwner } from '@tools/liveTools';
import type { Plugin } from '@tools/plugins';
import {
  seedDisabledToolDefaults,
  ToolAvailability,
} from '@tools/toolAvailability';
import {
  type ToolCatalog,
  ToolRegistry,
  toolTable,
  type ToolTable,
} from '@tools/toolTable';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { AppNamespace } from '@utils/system/appNamespace';

import { NATIVE_PLUGIN_HOST } from './nativePluginHost.js';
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

/** What a composition root composes its process from. */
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
  /** The host's usage layer, which owns its version-stamped sender and final
   *  drain. Absent, no usage is reported, as for an embedder, which has no
   *  version or editor of its own to stamp entries with. */
  readonly usageLog?: Layer.Layer<
    UsageLog,
    never,
    HttpClient.HttpClient | AppState
  >;
  /** The runtime's emission threshold for Effect diagnostics; no live setting
   *  changes it. Absent (an embedder), no logger, level or tracer is installed:
   *  its own decide. */
  readonly minimumLogLevel?: LogLevel.LogLevel;
  /** A single-project host's folder, whose `.env` its own reads see. */
  readonly workspace?: string;
  /** The host's skill sources; absent, the process discovers no skills. */
  readonly skills?: HostSkillOptions;
}

/** The runtime services a process is built over. */
type RuntimeServices =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner
  | StoreDriver;

/** The runtime a composition root makes over `processLayer`. Its build cannot
 *  fail, so the root has already decided what a `PluginsRefused` means (a host
 *  with a fixed list, `Layer.orDie`). */
export type ProcessRuntime = ManagedRuntime.ManagedRuntime<
  ProcessServices | Sessions,
  never
>;

/**
 * `effect` over this runtime's services, as a program rather than a run: a
 * composition root hands the process services to a program it must give away (a
 * shutdown handler, a host callback typed as an Effect) without stepping
 * through a Promise to get them.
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
    /** The session of `roots`, built now or the one already open, its view
     *  holding the stored runs. Its history is kept in memory only, and lost
     *  with the process, unless `options` say `persistent: true`. */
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
   * this layer's lifetime, with the application state that
   * `InstalledPlugins` reads and writes; the layer's release closes every
   * session still open. A list the harness cannot compose fails with
   * {@link PluginsRefused}, as {@link processLayer} says, and the
   * first-install tool switches are seeded into the application state under
   * the platform's storage directory. The harness logs with `Effect.log*`
   * through the loggers, level and tracer the embedder's program provides
   * (`Logger.layer`, `References.MinimumLogLevel`), and installs none of its
   * own.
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
  }: Composition): Layer.Layer<Sessions | AppState, PluginsRefused> {
    return sessionsLayer({
      storageRoot: platform.roots.storageRoot,
      settings: platform.roots.config.catalog,
      plugins,
      skills,
      secrets: Secrets.layer(platform.secrets, client),
    }).pipe(Layer.provide(platform.services));
  }
}

/**
 * The process services a composition root runs on and the {@link Sessions} over
 * them, for a `ManagedRuntime` the host disposes on shutdown. Disposal closes
 * every open session; a host whose resources must outlive them runs
 * `Sessions.closeAll` first.
 *
 * The host owns its process, so the model transport's dispatcher also becomes
 * the process's global one, and the rest of its HTTP traffic follows the same
 * proxy policy. An embedder's process (`Sessions.layer`) keeps its own.
 *
 * A plugin list the harness cannot compose fails the build with {@link
 * PluginsRefused} before anything is built. The global store is seeded with the
 * first-install tool switches. Every root run is labelled with a short title
 * from the helper model (its `run.description`): an extra model request per
 * root run, counted in the run's usage.
 *
 * The root provides the required services once (`nodePlatformServices`,
 * `@texra-ai/worldline/node`), and every session and run of the process uses
 * them.
 */
export function processLayer(
  options: ProcessLayerOptions,
): Layer.Layer<
  ProcessServices | Sessions,
  PluginsRefused,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner | StoreDriver
> {
  // Labels are read from the runtime's own context, so they are merged
  // into this layer's output, not provided to the sessions' construction.
  return Layer.mergeAll(
    sessionsLayer(options),
    Layer.succeed(LabelsRootRuns)(true),
    Layer.effectDiscard(installProcessHttpDispatcher),
  );
}

/** The process services, and the {@link SessionMap} and the catalog's owner
 *  that the `Sessions` above them need. */
function processServicesLayer(
  options: ProcessLayerOptions,
  table: ToolTable,
): Layer.Layer<
  RunServices | ToolCatalog | ToolCatalogOwner | SessionMap | StoreDriver,
  never,
  RuntimeServices
> {
  const {
    storageRoot,
    settings,
    secrets,
    usageLog = UsageLog.disabled,
    minimumLogLevel,
    workspace,
  } = options;
  const globalStorage = resolveGlobalStoragePath(storageRoot);
  // Seeded with the first-install tool switches as it is built, so before the
  // tool catalog first reads them, unless the user's list exists. A store that
  // cannot be read or written is a platform defect.
  const appState = globalAppStateLayer(globalStorage, settings).pipe(
    Layer.tap((context) =>
      seedDisabledToolDefaults(
        Context.get(context, AppState),
        options.plugins,
      ).pipe(Effect.orDie),
    ),
  );
  const catalog = toolCatalogLayer(table, mcpConfigPathOf(storageRoot), {
    copies: nativeCopiesDir(globalStorage),
    harness: NATIVE_PLUGIN_HOST,
  });
  // Keep the global handle outside session `Layer.fresh`; open failure is fatal.
  const globalDatabase = globalDatabaseLayer(globalStorage).pipe(Layer.orDie);
  const services = Layer.mergeAll(
    secrets,
    catalog,
    // One record of the plans' quotas per process: a reply on one project's
    // run tells every project's reader.
    PlanQuotas.layer,
  ).pipe(Layer.provideMerge(appState), Layer.provideMerge(AppSignals.layer));
  return SessionMap.layer.pipe(
    Layer.provideMerge(
      Layer.effect(
        GlobalValues,
        Effect.map(GlobalDatabase, ({ values }) => values),
      ),
    ),
    // Its finalizer drains the queue while HTTP is up.
    Layer.provideMerge(usageLog),
    // Its probes read the plugins' layers and the services below.
    Layer.provideMerge(ToolAvailability.layer),
    Layer.provideMerge(services),
    // One connection and one change poll per process, outside the entry.
    Layer.provideMerge(globalDatabase),
    Layer.provideMerge(
      Layer.mergeAll(
        minimumLogLevel ? effectDiagnosticsLayer(minimumLogLevel) : Layer.empty,
        FetchHttpClient.layer,
        Layer.succeed(HttpClient.TracerPropagationEnabled)(false), // no run trace ids to third parties
        Layer.effectContext(
          Effect.map(
            Effect.context<RuntimeServices>(),
            Context.pick(
              FileSystem.FileSystem,
              Path.Path,
              ChildProcessSpawner,
              StoreDriver,
            ),
          ),
        ),
        workspaceEnvironmentLayer(workspace),
        Layer.succeed(AppNamespace)(settings.namespace),
      ),
    ),
  );
}

function sessionsLayer(
  options: ProcessLayerOptions,
): Layer.Layer<ProcessServices | Sessions, PluginsRefused, RuntimeServices> {
  const sessions = (table: ToolTable) =>
    Layer.effect(
      Sessions,
      Effect.gen(function* () {
        const stores = Context.pick(
          SessionMap,
          GlobalValues,
          StoreDriver,
          ToolRegistry,
          AppNamespace,
        )(yield* Effect.context<ProcessServices | SessionMap | StoreDriver>());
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
          list: Effect.map(ScopedCache.values(map.sessions), (entries) =>
            entries.map(handle),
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
