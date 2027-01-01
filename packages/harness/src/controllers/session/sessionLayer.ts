/**
 * The {@link SessionMap} of sessions, one per storage root, each entry the
 * root-scoped graph and the session's owners over it, each served as its own
 * service; and the programs over that map that `Sessions`
 * (`processLayer.ts`) opens, lists and closes sessions with. Two opens of a
 * root return one session; an open borrows, a close finishes and releases.
 */
import {
  Clock,
  Context,
  Effect,
  Equal,
  Hash,
  Layer,
  Option,
  ScopedCache,
} from 'effect';

import { PeerSessions } from '@agent/runtime/peerSessions';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import type { SessionRequests } from './SessionRequests';
import {
  SESSION_CLOSE_DEADLINE_MS,
  sessionEventsLayer,
} from '@agent/runtime/sessionEventsLayer';
import { withLogChannel } from '@logger/effectLog';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  Database,
  type DatabaseOpenFailed,
  type DatabaseReadFailed,
  SessionOptionsConflict,
} from '@shared/session/database';
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { databaseLayer } from './databaseLayer';
import { recordProjectStore } from './projectDatabase';
import { onProjectMachine } from './projectMachine';
import {
  type SessionHandleInit,
  sessionOwnersLayer,
  stopSessionRuns,
} from './sessionOwners';
import { sessionViewLayer } from './sessionViewLayer';

const CHANNEL = 'sessionLayer';

/**
 * Which session an entry is: its storage root, with what the opener supplied
 * for building it. Equal and hashed by the root alone: two opens of one root
 * resolve one session, over what the first supplied, and nothing store-bound
 * is injected past that.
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
 *  services the session's owners are built over (the event log and the
 *  session view). */
export const sessionGraphLayer = <E, R>(
  database: Layer.Layer<Database, E, R>,
) =>
  sessionViewLayer.pipe(
    Layer.provideMerge(sessionEventsLayer.pipe(Layer.provideMerge(database))),
  );

/** The database a session of `key` is over: the root's store, which the
 *  session holds from its open to its close and records as that root's, or
 *  a fresh one in memory. */
const sessionDatabase = (key: SessionKey) =>
  key.open.persistent === true
    ? databaseLayer('persistent', key.storage).pipe(
        Layer.tap(() => recordProjectStore(key.open.roots)),
      )
    : databaseLayer('ephemeral');

/**
 * A session belongs to its storage root until an explicit close or process
 * shutdown. The cache owns its scope, including the services the session
 * runs on. Each entry builds a fresh layer so roots never share a view.
 */
export class SessionMap extends Context.Service<
  SessionMap,
  {
    readonly sessions: ScopedCache.ScopedCache<
      SessionKey,
      /** A session's services, and the database they run on. */
      Context.Context<SessionServices | SessionRequests | Database>,
      DatabaseOpenFailed | DatabaseReadFailed
    >;
    /** One lane per root for {@link openSession} and {@link closeSession}: a
     *  close holds the map entry for its one close budget, and an open landing
     *  meanwhile took that entry, then held a session the close shut under it.
     *  The map's own, not the module's: Durable Objects that share a JavaScript
     *  process may name their roots alike, and one must wait neither on
     *  another's lane nor on one its own last instance never freed. */
    readonly lanes: Map<string, PerKeyLane>;
  }
>()('@texra-ai/worldline/session/SessionMap') {
  static readonly layer = Layer.effect(
    SessionMap,
    Effect.gen(function* () {
      const sessions: Effect.Success<ReturnType<typeof make>> = yield* make(
        (key) =>
          Effect.suspend(() => ScopedCache.entries(sessions)).pipe(
            Effect.map((entries) =>
              Array.from(entries).flatMap(([other, context]) =>
                other.storage === key.storage ? [] : [context],
              ),
            ),
          ),
      );
      return { sessions, lanes: new Map() };
    }),
  );
}

/** The map, each session built with the reader of the `others` its tools
 *  reach, which runs only once the map exists. */
const make = (others: (key: SessionKey) => PeerSessions['Service']) =>
  ScopedCache.make({
    capacity: Infinity,
    lookup: (key: SessionKey) => {
      // One layer, built once: the graph runs on the connection the entry
      // holds.
      const database = sessionDatabase(key);
      return Layer.build(
        sessionOwnersLayer(key.open).pipe(
          // The session's runs alone: its store stays on this machine.
          onProjectMachine(key.open.roots),
          Layer.provide(sessionGraphLayer(database)),
          Layer.provide(Layer.succeed(PeerSessions)(others(key))),
          Layer.merge(database),
          Layer.fresh,
        ),
      );
    },
  });

const inRootLane =
  (storage: string) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    Effect.flatMap(SessionMap, ({ lanes }) =>
      withPerKeyLane(lanes, storage)(self),
    );

/** The first open supplies the session's options. A later one requesting
 *  the other store is refused. No failure stays in the cache. */
export const openSession = (open: SessionHandleInit) =>
  Effect.gen(function* () {
    const { sessions } = yield* SessionMap;
    const key = new SessionKey(open);
    const held = yield* ScopedCache.get(sessions, key).pipe(
      Effect.onError(() => ScopedCache.invalidate(sessions, key)),
    );
    if (Context.get(held, Database).persistent !== (open.persistent === true))
      return yield* new SessionOptionsConflict({
        message: `The session of ${key.storage} is already open over the other store; close it before opening it differently.`,
      });
    return held;
  }).pipe(inRootLane(open.roots.storage));

/** When a close that starts now stops waiting, in epoch milliseconds: one
 *  close budget from now. */
const closeDeadline = Effect.map(
  Clock.currentTimeMillis,
  (now) => now + SESSION_CLOSE_DEADLINE_MS,
);

/** The session of `key` once it is open, if that is by `until`. Waits on
 *  the opener's lock so an interrupted opener can release its own lookup
 *  and no reader keeps it running. */
const openBy = (key: SessionKey, until: number) =>
  Effect.gen(function* () {
    const { sessions } = yield* SessionMap;
    const left = Math.max(0, until - (yield* Clock.currentTimeMillis));
    return yield* ScopedCache.getSuccess(sessions, key).pipe(
      inRootLane(key.storage),
      Effect.timeoutOrElse({
        duration: left,
        orElse: () =>
          Effect.logWarning(
            `Session ${key.storage} was still opening past the close budget; it is skipped here and released with the process.`,
          ).pipe(withLogChannel(CHANNEL), Effect.as(Option.none())),
      }),
    );
  });

/** The sessions open now, with those still opening that open by `until`. */
const sessionsOpenBy = Effect.fnUntraced(function* (until: number) {
  const { sessions } = yield* SessionMap;
  const built = yield* ScopedCache.entries(sessions);
  const contexts = built.map(([, context]) => context);
  if (built.length === (yield* ScopedCache.size(sessions))) return contexts;
  const ready = new Set(built.map(([key]) => key.storage));
  const pending = yield* Effect.forEach(
    (yield* ScopedCache.keys(sessions)).filter(
      (key) => !ready.has(key.storage),
    ),
    (key) => openBy(key, until),
    { concurrency: 'unbounded' },
  );
  for (const entry of pending)
    if (Option.isSome(entry)) contexts.push(entry.value);
  return contexts;
});

/** History includes sessions still opening, up to the close budget. */
export const listSessions = Effect.flatMap(closeDeadline, sessionsOpenBy);

/** {@link closeSession}, waiting for its runs until `until` says. */
const closeWithin = (roots: WorkspaceRoots, until: Effect.Effect<number>) =>
  Effect.gen(function* () {
    const { sessions } = yield* SessionMap;
    const key = new SessionKey({ roots });
    const held = yield* ScopedCache.getSuccess(sessions, key);
    // A root with nothing open: nothing to finish.
    if (Option.isNone(held)) return;
    const live = yield* stopSessionRuns(held.value, yield* until);
    if (live.length > 0)
      yield* Effect.logWarning(
        `Session ${key.storage} closed with runs still live past its budget; they read as interrupted at the next open: ${live.join(', ')}`,
      ).pipe(withLogChannel(CHANNEL));
    yield* ScopedCache.invalidate(sessions, key);
  }).pipe(Effect.uninterruptible, inRootLane(roots.storage));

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
  closeWithin(roots, closeDeadline);

/** A process shutdown's close: every held session at once, and each one
 *  still opening once it opens, all under one close budget. */
export const closeAllSessions = Effect.gen(function* () {
  const until = yield* closeDeadline;
  const { sessions } = yield* SessionMap;
  yield* Effect.forEach(
    yield* ScopedCache.keys(sessions),
    (key) =>
      Effect.flatMap(openBy(key, until), (opened) =>
        Option.isNone(opened)
          ? Effect.void
          : closeWithin(key.open.roots, Effect.succeed(until)),
      ),
    { concurrency: 'unbounded', discard: true },
  );
});
