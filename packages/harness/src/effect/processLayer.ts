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
  ScopedCache,
  type ManagedRuntime,
  type Path,
} from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import type { RunServices } from '@agent/runtime/ToolServices';
import type { OpenOptions } from '@agent/runtime/SessionHandle';
import { LabelsRootRuns } from '@agent/runtime/sessionDescription';
import { globalAppStateLayer } from '@controllers/session/appStateStore';
import { projectRuns } from '@controllers/session/projectRuns';
import {
  closeAllSessions,
  closeSession,
  type NodeServices,
  openSession,
  SessionMap,
  processServicesLayer,
  type ProcessServicesOptions,
} from '@controllers/session/sessionLayer';
import { installProcessHttpDispatcher } from '@platform/defaults/longRunningModelTransport';
import { nodePlatformServices } from '@platform/defaults/nodeServices';
import { resolveGlobalStoragePath } from '@platform/defaults/workspaceStorage';
import { AppState } from '@platform/interfaces';
import { GlobalValues } from '@platform/processRuntime';
import { Secrets } from '@platform/secrets';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  type DatabaseReadFailed,
  type ProjectRunQuery,
  ProjectDatabases,
  type SessionOpenError,
} from '@shared/session/database';
import type { ProjectRun } from '@shared/session/sessionView';
import { HostSkillSources } from '@skills/runtimeSkills';
import type { HostSkillOptions } from '@skills/skillSources';
import { seedDisabledToolDefaults } from '@tools/toolAvailability';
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

/** What a composition root composes its process from: the services' options
 *  and its skill sources. */
export interface ProcessLayerOptions extends Omit<
  ProcessServicesOptions,
  'appState'
> {
  /** The host's skill sources; absent, the process discovers no skills. */
  readonly skills?: HostSkillOptions;
  /** The global store; absent, the one under the process's global storage
   *  root. */
  readonly appState?: ProcessServicesOptions['appState'];
}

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
  appState: NonNullable<ProcessServicesOptions['appState']>,
  plugins: ProcessLayerOptions['plugins'],
) =>
  appState.pipe(
    Layer.tap((context) =>
      seedDisabledToolDefaults(Context.get(context, AppState), plugins).pipe(
        Effect.orDie,
      ),
    ),
  );

function sessionsLayer(
  options: ProcessLayerOptions,
): Layer.Layer<ProcessServices | Sessions, PluginsRefused, NodeServices> {
  const appState =
    options.appState ??
    seeded(
      globalAppStateLayer(
        resolveGlobalStoragePath(options.storageRoot),
        options.settings,
      ),
      options.plugins,
    );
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
      Layer.provideMerge(processServicesLayer({ ...options, appState }, table)),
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
