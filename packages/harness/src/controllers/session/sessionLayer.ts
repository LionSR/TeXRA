/**
 * {@link processServicesLayer}: the process services and the {@link SessionMap}
 * of sessions, one per storage root, each entry the root-scoped graph and the
 * session's owners over it, each served as its own service; and the programs
 * over that map that `Sessions` (`sessionPrograms.ts`) opens, lists and
 * closes sessions with. Two opens of a root return one session; an open
 * borrows, a close finishes and releases.
 */
import {
  Context,
  Deferred,
  Duration,
  Effect,
  Equal,
  FileSystem,
  Hash,
  Iterable,
  Layer,
  LayerMap,
  type LogLevel,
  Option,
  Path,
  RcMap,
} from 'effect';
import { FetchHttpClient, HttpClient } from 'effect/http';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { makeRetryGate, RouteRetries } from '@agent/runtime/ModelRetryGate';
import { PlanQuotas } from '@agent/runtime/modelAccess/planQuotas';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  SESSION_CLOSE_DEADLINE_MS,
  sessionEventsLayer,
} from '@agent/runtime/sessionEventsLayer';
import type { RunServices } from '@agent/runtime/ToolServices';
import type { SessionHandleInit } from '@agent/runtime/SessionHandle';
import { nativeCopiesDir } from '@common/plugins/installedPlugins';
import { mcpConfigPathOf } from '@common/plugins/mcpServers';
import { logFailure, withLogChannel } from '@logger/effectLog';
import { effectDiagnosticsLayer } from '@logger/effectDiagnostics';
import { AppSignals } from '@platform/appSignals';
import type { AppState } from '@platform/interfaces';
import { globalStorageFsLayer, SessionRoots } from '@platform/rootedFs';
import type { Secrets } from '@platform/secrets';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';
import { resolveGlobalStoragePath } from '@platform/defaults/workspaceStorage';
import type { SessionCloseReport } from '@shared/schemas';
import {
  Database,
  ProjectDatabases,
  type DatabaseOpenFailed,
  type DatabaseReadFailed,
  GlobalDatabase,
  SessionOptionsConflict,
  type SessionOpenError,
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
import {
  SessionViewService,
  TranscriptSubscriptions,
} from '@shared/session/sessionViewService';
import { sessionOwnersLayer, stopSessionRuns } from './sessionOwners';
import {
  LocalRuntimeSource,
  sessionInputsLayer,
  TextChunkSource,
} from './sessionInputsLayer';
import { SessionWorkspace } from '@shared/session/sessionWorkspace';

const CHANNEL = 'sessionLayer';

/**
 * Which session an entry is: its storage root (`SessionView.key`), with what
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

/** The runtime graph of one root: the root-scoped services the
 *  session's owners are built over. */
const sessionGraphLayer = (key: SessionKey) => {
  const database: Layer.Layer<
    Database,
    DatabaseOpenFailed,
    ProjectDatabases | Layer.Services<ReturnType<typeof databaseLayer>>
  > =
    key.open.persistent === true
      ? Layer.effect(
          Database,
          Effect.flatMap(ProjectDatabases, (databases) =>
            RcMap.get(databases, key.storage),
          ),
        )
      : databaseLayer('ephemeral');
  return SessionViewService.layer.pipe(
    Layer.provideMerge(sessionInputsLayer),
    Layer.provideMerge(sessionEventsLayer.pipe(Layer.provideMerge(database))),
    Layer.provideMerge(
      Layer.mergeAll(
        LocalRuntimeSource.layer,
        TextChunkSource.layer,
        TranscriptSubscriptions.layer,
      ),
    ),
    Layer.provideMerge(Layer.succeed(SessionWorkspace)(key.open.roots)),
  );
};

/**
 * One session per root, held by the map until `close` releases it or the
 * runtime goes. Opens borrow (released at once) and the idle lifetime is
 * infinite, so the application, never a reader's detachment, ends a session.
 * Entries are `Layer.fresh`, else roots share one session view. Only
 * `Sessions` and the test kernel read it, through the programs below.
 */
export class SessionMap extends Context.Service<
  SessionMap,
  LayerMap.LayerMap<
    SessionKey,
    SessionServices,
    DatabaseOpenFailed | DatabaseReadFailed
  >
>()('@texra-ai/worldline/session/SessionMap') {
  static readonly layer = Layer.effect(
    SessionMap,
    Effect.suspend(() => {
      return LayerMap.make(
        (key: SessionKey) =>
          Layer.fresh(
            sessionOwnersLayer(key.open).pipe(
              Layer.provide(sessionGraphLayer(key)),
            ),
          ),
        { idleTimeToLive: Duration.infinity },
      );
    }),
  );
}

/** One lane per root for {@link openSession} and {@link closeSession}: a
 *  close holds the map entry for its one close budget, and an open landing
 *  meanwhile took that entry, then held a session the close shut under it. */
const rootLanes = new Map<string, PerKeyLane>();

/** The session of `open`'s root: built now, or the one already open, which
 *  `open` is read only to build: a later opener of the same root gets the
 *  session the first one built, and one asking for the other store is
 *  refused. A build that fails leaves no entry behind (the map would
 *  otherwise answer every later open of the root with the cached failure).
 *  The session returned (its services, as a context) is borrowed access
 *  with no disposal obligation: a close is how a session ends. */
export const openSession = (open: SessionHandleInit) =>
  Effect.gen(function* () {
    const sessions = yield* SessionMap;
    const key = new SessionKey(open);
    const context = yield* sessions
      .contextEffect(key)
      .pipe(Effect.onError(() => sessions.invalidate(key)));
    // Read once held, so racing first opens agree: the other store refused.
    const store = (init: SessionHandleInit) => init.persistent === true;
    for (const held of yield* RcMap.keys(sessions.rcMap))
      if (held.storage === key.storage && store(held.open) !== store(open))
        return yield* new SessionOptionsConflict({
          storage: key.storage,
          message: `The session of ${key.storage} is already open over the other store; close it before opening it differently.`,
        });
    return context;
  }).pipe(Effect.scoped, withPerKeyLane(rootLanes, open.roots.storage));

/** Every session the map holds, entries still building waited for at once
 *  within the close budget; one released, or opening past it, is skipped. */
export const listSessions = Effect.gen(function* () {
  const sessions = yield* SessionMap;
  const entries = yield* Effect.forEach(
    yield* RcMap.keys(sessions.rcMap),
    (key) =>
      sessions.contextEffectOption(key).pipe(
        Effect.scoped,
        Effect.catch(unopenedEntry(key)),
        // A store that will not open must not hold a shutdown: past the
        // close budget the entry is skipped, said once, and released with
        // the map.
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
  return entries.flatMap(Option.toArray);
});

/** Every session the map holds built now, read without waiting: an entry
 *  still building is left out, so no reader waits on a store being opened
 *  (`Sessions.list`). */
export const builtSessions = Effect.gen(function* () {
  const sessions = yield* SessionMap;
  const { state } = sessions.rcMap;
  if (state._tag === 'Closed') return [];
  const built = [...state.map].flatMap(([key, entry]) =>
    Deferred.isDoneUnsafe(entry.deferred) ? [key] : [],
  );
  // Each entry is done: retaining it answers at once.
  const entries = yield* Effect.forEach(built, (key) =>
    sessions
      .contextEffectOption(key)
      .pipe(Effect.scoped, Effect.catch(unopenedEntry(key))),
  );
  return entries.flatMap(Option.toArray);
});

/** An entry whose build failed holds no session: its opener fails with the
 *  cause; a reader that only waited on it reads it as absent, cause logged. */
const unopenedEntry =
  (key: SessionKey) =>
  (error: SessionOpenError): Effect.Effect<Option.Option<never>> =>
    logFailure(
      CHANNEL,
      `Session ${key.storage} failed to open; it holds no session.`,
    )(error).pipe(Effect.as(Option.none()));

/** The session held for `root`, if the map holds one: an entry still building
 *  is waited for, never skipped, which is what lets a close issued right after
 *  an open find the session ({@link openSession}). Builds nothing. */
const heldSession = Effect.fn('heldSession')(function* (root: string) {
  const sessions = yield* SessionMap;
  const keys = yield* RcMap.keys(sessions.rcMap);
  const key = Option.getOrUndefined(
    Iterable.findFirst(keys, (key) => key.storage === root),
  );
  if (key === undefined) return undefined;
  const held = yield* sessions
    .contextEffectOption(key)
    .pipe(Effect.scoped, Effect.catch(unopenedEntry(key)));
  if (Option.isNone(held)) return undefined;
  return { key, session: held.value };
});

/**
 * Close the session of one root, the one way a session ends, and never
 * another root's: refuse new runs; interrupt every run and wait for its
 * fiber to exit within its budget ({@link SESSION_CLOSE_DEADLINE_MS});
 * release the entry, whose
 * finalizers flush and unwind. A close writes no stop and no end: each run
 * is left as its rows stand and reads as interrupted, resumable, at the
 * next open, as after a crash. One still live past the budget is reported
 * abandoned. Uninterruptible: the budget is its one cancellation, and
 * every step after it still runs. A root with no open session reports
 * nothing abandoned. */
export const closeSession = (root: string) =>
  Effect.gen(function* () {
    const sessions = yield* SessionMap;
    const held = yield* heldSession(root);
    // A root with nothing open: nothing to finish, nothing abandoned.
    if (held === undefined)
      return { abandoned: [] } satisfies SessionCloseReport;
    const { abandoned } = yield* stopSessionRuns(held.session);
    if (abandoned.length > 0)
      yield* Effect.logWarning(
        `Session ${root} closed with runs still live past its budget; they read as interrupted at the next open: ${abandoned.join(', ')}`,
      ).pipe(withLogChannel(CHANNEL));
    yield* sessions.invalidate(held.key);
    return { abandoned } satisfies SessionCloseReport;
  }).pipe(Effect.uninterruptible, withPerKeyLane(rootLanes, root));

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
 *  the catalog's owner its shutdown drains and the project stores and the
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
    // One retry gate per process: a 429 cools a credential for every project.
    Layer.sync(RouteRetries, makeRetryGate),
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
    // Every session shares this process's global-storage view.
    Layer.provideMerge(globalStorageFsLayer(globalStorage)),
    // The records' handle on that same root, for the same reason: one
    // connection and one change poll per process, outside the entry.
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

/**
 * A process shutdown's close: drain what the plugins' pollers accepted (a
 * GitHub poll round's delivery lands before the sessions close), then close
 * every held session at once, each under its close budget. One session's
 * close drains nothing, because a drain ends that work for every session of
 * the process.
 */
export const closeAllSessions = Effect.gen(function* () {
  yield* (yield* ToolCatalogOwner).drain;
  return yield* Effect.forEach(
    yield* listSessions,
    (session) => closeSession(Context.get(session, SessionRoots).storage),
    { concurrency: 'unbounded' },
  );
});
