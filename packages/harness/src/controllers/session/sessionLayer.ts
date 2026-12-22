/**
 * {@link processServicesLayer}: the process services and the {@link SessionMap}
 * of sessions, one per storage root, each entry the root-scoped graph and the
 * session's owners over it, each served as its own service; and the programs
 * over that map that `Sessions` (`processLayer.ts`) opens, lists and
 * closes sessions with. Two opens of a root return one session; an open
 * borrows, a close finishes and releases.
 */
import {
  Context,
  Effect,
  Equal,
  FileSystem,
  Hash,
  Layer,
  type LogLevel,
  Option,
  Path,
  RcMap,
  ScopedCache,
} from 'effect';
import { FetchHttpClient, HttpClient } from 'effect/http';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { PlanQuotas } from '@agent/runtime/modelAccess/planQuotas';
import { PeerSessions } from '@agent/runtime/peerSessions';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import type { SessionRequests } from './SessionRequests';
import {
  SESSION_CLOSE_DEADLINE_MS,
  sessionEventsLayer,
} from '@agent/runtime/sessionEventsLayer';
import type { RunServices } from '@agent/runtime/ToolServices';
import type { SessionHandleInit } from '@agent/runtime/SessionHandle';
import { nativeCopiesDir } from '@common/plugins/installedPlugins';
import { mcpConfigPathOf } from '@common/plugins/mcpServers';
import { withLogChannel } from '@logger/effectLog';
import { effectDiagnosticsLayer } from '@logger/effectDiagnostics';
import { AppSignals } from '@platform/appSignals';
import type { AppState } from '@platform/interfaces';
import { SessionRoots } from '@platform/rootedFs';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { Secrets } from '@platform/secrets';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';
import { resolveGlobalStoragePath } from '@platform/defaults/workspaceStorage';
import {
  Database,
  ProjectDatabases,
  type DatabaseOpenFailed,
  type DatabaseReadFailed,
  GlobalDatabase,
  SessionOptionsConflict,
} from '@shared/session/database';
import type { SettingsCatalog } from '@shared/state/stateSettings';
import { UsageLog } from '@shared/usageLog';
import { ToolCatalogOwner } from '@tools/liveTools';
import { pluginCatalogLayer } from '@tools/pluginCatalog';
import type { Plugin } from '@tools/plugins';
import type { ToolCatalog, ToolTable } from '@tools/toolTable';
import { toolAvailabilityLayer } from '@tools/toolAvailability';
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { AppNamespace } from '@utils/system/appNamespace';
import { databaseLayer } from './databaseLayer';
import { globalDatabaseLayer } from './globalDatabaseLayer';
import { processStoresLayer } from './appStateStore';
import { projectDatabaseLayer } from './projectDatabase';
import { sessionOwnersLayer, stopSessionRuns } from './sessionOwners';
import { sessionViewLayer } from './sessionViewLayer';
import { SessionWorkspace } from './sessionWorkspace';

const CHANNEL = 'sessionLayer';

/**
 * Which session an entry is: its storage root, with what
 * the opener supplied for building it. Equal and hashed by the root alone:
 * two opens of one root resolve one session, over what the first supplied,
 * and nothing store-bound is injected past that.
 */
class SessionKey implements Equal.Equal {
  readonly open: SessionHandleInit;
  /** The root the map keys and releases the session by, read once so a
   *  caller that changes its roots record later cannot move the key. */
  readonly storage: string;
  constructor(open: SessionHandleInit) {
    this.open = open;
    this.storage = open.roots.storage;
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof SessionKey && that.storage === this.storage;
  }

  [Hash.symbol](): number {
    return Hash.string(this.storage);
  }
}

/** The runtime graph of one root over its `database`: the root-scoped
 *  services the session's owners are built over (the event log, the
 *  session view and the root itself). */
export const sessionGraphLayer = <E, R>(
  database: Layer.Layer<Database, E, R>,
  roots: SessionWorkspace['Service'],
) =>
  sessionViewLayer.pipe(
    Layer.provideMerge(sessionEventsLayer.pipe(Layer.provideMerge(database))),
    Layer.provideMerge(Layer.succeed(SessionWorkspace)(roots)),
  );

/** The database a session of `key` is over: the process's handle on the
 *  root's store, or a fresh in-memory one. */
const sessionDatabase = (
  key: SessionKey,
): Layer.Layer<
  Database,
  DatabaseOpenFailed,
  ProjectDatabases | Layer.Services<ReturnType<typeof databaseLayer>>
> =>
  key.open.persistent === true
    ? Layer.effect(
        Database,
        Effect.flatMap(ProjectDatabases, (databases) =>
          RcMap.get(databases, key.storage),
        ),
      )
    : databaseLayer('ephemeral');

/**
 * A session belongs to its storage root until an explicit close or process
 * shutdown. The cache owns its scope, including the services the session
 * runs on. Each entry builds a fresh layer so roots never share a view.
 */
export class SessionMap extends Context.Service<
  SessionMap,
  ScopedCache.ScopedCache<
    SessionKey,
    {
      readonly context: Context.Context<SessionServices | SessionRequests>;
      readonly persistent: boolean;
    },
    DatabaseOpenFailed | DatabaseReadFailed
  >
>()('@texra-ai/worldline/session/SessionMap') {
  static readonly layer = Layer.effect(
    SessionMap,
    Effect.gen(function* () {
      const map: Effect.Success<ReturnType<typeof make>> = yield* make((key) =>
        Effect.suspend(() => ScopedCache.entries(map)).pipe(
          Effect.map((entries) =>
            Array.from(entries).flatMap(([other, { context }]) =>
              other.storage === key.storage ? [] : [context],
            ),
          ),
        ),
      );
      return map;
    }),
  );
}

/** The map, each session built with the reader of the `others` its tools
 *  reach, which runs only once the map exists. */
const make = (others: (key: SessionKey) => PeerSessions['Service']) =>
  ScopedCache.make({
    capacity: Infinity,
    lookup: (key: SessionKey) =>
      Layer.build(
        sessionOwnersLayer(key.open).pipe(
          Layer.provide(
            sessionGraphLayer(sessionDatabase(key), key.open.roots),
          ),
          Layer.provide(Layer.succeed(PeerSessions)(others(key))),
          Layer.fresh,
        ),
      ).pipe(
        Effect.map((context) => ({
          context,
          persistent: key.open.persistent === true,
        })),
      ),
  });

/** One lane per root for {@link openSession} and {@link closeSession}: a
 *  close holds the map entry for its one close budget, and an open landing
 *  meanwhile took that entry, then held a session the close shut under it. */
const rootLanes = new Map<string, PerKeyLane>();

/** The first open supplies the session's options. A later one requesting
 *  the other store is refused. No failure stays in the cache. */
export const openSession = (open: SessionHandleInit) =>
  Effect.gen(function* () {
    const sessions = yield* SessionMap;
    const key = new SessionKey(open);
    const held = yield* ScopedCache.get(sessions, key).pipe(
      Effect.onError(() => ScopedCache.invalidate(sessions, key)),
    );
    if (held.persistent !== (open.persistent === true))
      return yield* new SessionOptionsConflict({
        message: `The session of ${key.storage} is already open over the other store; close it before opening it differently.`,
      });
    return held.context;
  }).pipe(withPerKeyLane(rootLanes, open.roots.storage));

/** History and shutdown include sessions still opening, up to the close
 *  budget. Wait on the opener's lock so an interrupted opener can release
 *  its own lookup and no reader keeps it running. */
export const listSessions = Effect.gen(function* () {
  const sessions = yield* SessionMap;
  const built = yield* ScopedCache.entries(sessions);
  const contexts = built.map(([, entry]) => entry.context);
  if (built.length === (yield* ScopedCache.size(sessions))) return contexts;
  const ready = new Set(built.map(([key]) => key.storage));
  const pending = yield* Effect.forEach(
    (yield* ScopedCache.keys(sessions)).filter(
      (key) => !ready.has(key.storage),
    ),
    (key) =>
      ScopedCache.getSuccess(sessions, key).pipe(
        withPerKeyLane(rootLanes, key.storage),
        Effect.timeoutOrElse({
          duration: SESSION_CLOSE_DEADLINE_MS,
          orElse: () =>
            Effect.logWarning(
              `Session ${key.storage} was still opening past the close budget; it is skipped here and released with the process.`,
            ).pipe(withLogChannel(CHANNEL), Effect.as(Option.none())),
        }),
      ),
    { concurrency: 'unbounded' },
  );
  for (const entry of pending)
    if (Option.isSome(entry)) contexts.push(entry.value.context);
  return contexts;
});

/**
 * Close the session of one root, the one way a session ends, and never
 * another root's: refuse new runs; interrupt every run and wait for its
 * fiber to exit within its budget ({@link SESSION_CLOSE_DEADLINE_MS});
 * release the entry, whose
 * finalizers flush and unwind. A close writes no stop and no end: each run
 * is left as its rows stand and reads as interrupted, resumable, at the
 * next open, as after a crash. One still live past the budget is logged and
 * keeps the session refusing new work until it ends. Uninterruptible: the
 * budget is its one cancellation, and every step after it still runs. */
export const closeSession = (roots: WorkspaceRoots) =>
  Effect.gen(function* () {
    const sessions = yield* SessionMap;
    const key = new SessionKey({ roots });
    const held = yield* ScopedCache.getSuccess(sessions, key);
    // A root with nothing open: nothing to finish.
    if (Option.isNone(held)) return;
    const live = yield* stopSessionRuns(held.value.context);
    if (live.length > 0)
      yield* Effect.logWarning(
        `Session ${key.storage} closed with runs still live past its budget; they read as interrupted at the next open: ${live.join(', ')}`,
      ).pipe(withLogChannel(CHANNEL));
    yield* ScopedCache.invalidate(sessions, key);
  }).pipe(Effect.uninterruptible, withPerKeyLane(rootLanes, roots.storage));

/** What the process services are composed from: the app's plugins and the
 *  host's own ports; what every host builds the same way (the process
 *  identity, the global root's database) has a default. */
export interface ProcessServicesOptions {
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
  /** The global application-state layer, acquired in this runtime's scope
   *  (`processLayer` picks the host's and seeds it). */
  readonly appState: Layer.Layer<AppState, DatabaseOpenFailed, GlobalDatabase>;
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
}

/** The Node standard-library services a process is built over
 *  (`nodePlatformServices` in a host; a suite may script the spawner). */
export type NodeServices =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner;

/** The process services and the {@link SessionMap} (one session per storage
 *  root), which the public `processLayer` serves its `Sessions` over, with
 *  the catalog's owner its sessions take their tools from and the project stores and the
 *  process's identity that its cold reads take; `processLayer`'s type serves
 *  none of them. The table is the one that composition validated. The
 *  filesystem, path and child-process spawner are whoever builds the
 *  layer's, served on to every session and run. */
export function processServicesLayer(
  {
    storageRoot,
    settings,
    secrets,
    appState,
    toolAvailability = toolAvailabilityLayer,
    usageLog = UsageLog.disabled,
    minimumLogLevel,
    workspace,
  }: Omit<ProcessServicesOptions, 'plugins'>,
  table: ToolTable,
): Layer.Layer<
  RunServices | ToolCatalog | ToolCatalogOwner | SessionMap | ProjectDatabases,
  never,
  NodeServices
> {
  const globalStorage = resolveGlobalStoragePath(storageRoot);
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

/** A process shutdown's close: every held session at once, each under its
 *  close budget. */
export const closeAllSessions = Effect.flatMap(listSessions, (sessions) =>
  Effect.forEach(
    sessions,
    (session) => closeSession(Context.get(session, SessionRoots)),
    { concurrency: 'unbounded', discard: true },
  ),
);
