/**
 * `SessionViewService`: the one in-process `SessionView` of a session. An
 * update fiber, forked under the layer's scope, applies complete, ordered
 * input batches (`SessionInputs.read`) to the session's view updater and
 * publishes each result to a `SubscriptionRef` every renderer of the session
 * reads; nothing else writes it.
 *
 * The reads are re-run for every value of the transcript subscription set,
 * the first included, after the seq the view has applied for each aggregate
 * and from the view's cursor: `switchMap` closes the previous set's reads,
 * and each batch arrives whole, so an incomplete or superseded read never
 * reaches the updater.
 *
 * The service holds no log: a view across a process boundary is built from
 * its transport's inputs (`RemoteSessionView`). The publisher's batches as
 * this view has applied them, `SessionStore.applied`, are released by
 * `ref`'s cursor where the log is (`sessionStore.ts`).
 */
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  type Scope,
  Stream,
  SubscriptionRef,
} from 'effect';

import type {
  CommitOrdinal,
  RunId,
  SessionViewInput,
  TranscriptSubscription,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionEvents } from '@shared/session/sessionEvents';
import { SessionInputs } from '@shared/session/sessionInputs';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { topRuns, type SessionView } from '@shared/session/sessionView';
import type {
  SessionViewAccessShape,
  SubscribeTranscripts,
  TranscriptInterest,
} from '@shared/session/sessionViewAccess';

/**
 * The aggregates some surface holds a transcript subscription on: the union
 * of one set per port, a level a reader captures on subscribe.
 */
export class TranscriptSubscriptions extends Context.Service<
  TranscriptSubscriptions,
  {
    /** The merged interest of all subscribers. */
    readonly ref: SubscriptionRef.SubscriptionRef<
      readonly TranscriptSubscription[]
    >;
    /** Subscribe `set` for the caller's scope, as
     *  `SessionViewAccessShape.subscribe` does. */
    readonly subscribe: SubscribeTranscripts;
  }
>()('@texra-ai/worldline/session/TranscriptSubscriptions') {
  static readonly layer = Layer.effect(
    TranscriptSubscriptions,
    Effect.gen(function* () {
      const ref = yield* SubscriptionRef.make<
        readonly TranscriptSubscription[]
      >([]);
      // One entry per subscriber, keyed by the token its scope holds.
      const ports = new Map<object, readonly TranscriptSubscription[]>();
      const write = (
        key: object,
        set: readonly TranscriptSubscription[] | null,
      ) =>
        SubscriptionRef.updateSome(ref, (current) => {
          if (set === null) ports.delete(key);
          else ports.set(key, set);
          // A port that has read further cannot shorten another port's read.
          const byId = new Map<RunId, TranscriptSubscription>();
          for (const entries of ports.values())
            for (const entry of entries) {
              const held = byId.get(entry.id);
              if (!held || entry.fromSeq < held.fromSeq)
                byId.set(entry.id, entry);
            }
          // Reordering a set or releasing a duplicate interest needs no replay.
          return current.length === byId.size &&
            current.every(
              ({ id, fromSeq }) => byId.get(id)?.fromSeq === fromSeq,
            )
            ? Option.none()
            : Option.some([...byId.values()]);
        });
      return {
        ref,
        subscribe: Effect.fnUntraced(function* (set) {
          const key = {};
          yield* Effect.acquireRelease(write(key, set), () => write(key, null));
          return { set: (next) => write(key, next) };
        }),
      };
    }),
  );
}

/** Build one view per complete read. Each consumer starts with a fresh
 *  updater, so a replay cannot share state with an earlier subscription. */
export const sessionViews = <E, R>(
  reads: Stream.Stream<readonly SessionViewInput[], E, R>,
): Stream.Stream<SessionView, E, R> =>
  Stream.suspend(() => Stream.map(reads, makeSessionViewUpdater().apply));

export class SessionViewService extends Context.Service<
  SessionViewService,
  {
    readonly ref: SubscriptionRef.SubscriptionRef<SessionView>;
    /** Wait only while publication trails the requested commit. */
    readonly applied: (commit: CommitOrdinal) => Effect.Effect<SessionView>;
    readonly listing: () => Effect.Success<SessionViewAccessShape['listing']>;
    /**
     * From the first complete replay: the current view on subscribe, then every
     * later one, ending as the update fiber does. A reader waiting on a view
     * that will never be published must not wait forever: the stream dies
     * with the fiber's defect, and ends when the graph closes under it.
     */
    readonly changes: Stream.Stream<SessionView>;
  }
>()('@texra-ai/worldline/session/SessionView') {
  static readonly layer = Layer.effect(
    SessionViewService,
    Effect.gen(function* () {
      const inputs = yield* SessionInputs;
      const subscriptions = yield* TranscriptSubscriptions;
      const updater = makeSessionViewUpdater();
      const initial = updater.current();
      const ref = yield* SubscriptionRef.make(initial);
      const updating = yield* Effect.forkScoped(
        SubscriptionRef.changes(subscriptions.ref).pipe(
          Stream.switchMap((set) =>
            Stream.unwrap(
              SubscriptionRef.get(ref).pipe(
                Effect.map((view) =>
                  inputs.read({
                    aggregates: set.map((entry) => {
                      const applied = view.transcriptSeq.get(entry.id);
                      return applied === undefined
                        ? entry
                        : { id: entry.id, fromSeq: applied + 1 };
                    }),
                    cursor: view.cursor,
                  }),
                ),
              ),
            ),
          ),
          // Replay arrives as one batch, so an incomplete or superseded read
          // never reaches the updater.
          Stream.runForEach((batch) =>
            SubscriptionRef.update(ref, () => updater.apply(batch)),
          ),
          Effect.tapDefect((defect) =>
            Effect.logError(
              'Session view update died; the view no longer advances',
            ).pipe(Effect.annotateLogs({ data: defect })),
          ),
        ),
      );
      // The update fiber's own exit ends the level stream: a defect fails
      // every reader of `changes` at the boundary that named it once above;
      // the graph closing, an interrupt, ends them cleanly.
      const changes = SubscriptionRef.changes(ref).pipe(
        // The first complete replay is the baseline. Comparing it to the
        // empty placeholder would announce every past completion as new.
        Stream.dropWhile((view) => view === initial),
        Stream.interruptWhen(
          Effect.flatMap(Fiber.await(updating), (exit) =>
            Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
              ? Effect.failCause(exit.cause)
              : Effect.void,
          ),
        ),
      );
      return {
        ref,
        changes,
        applied: (commit) =>
          Effect.suspend(() => {
            const view = SubscriptionRef.getUnsafe(ref);
            if (view !== initial && view.cursor >= commit)
              return Effect.succeed(view);
            return changes.pipe(
              Stream.filter(({ cursor }) => cursor >= commit),
              Stream.runHead,
              Effect.flatMap((level) =>
                Option.isSome(level)
                  ? Effect.succeed(level.value)
                  : Effect.die(
                      new Error(
                        'Session view stopped before applying a commit',
                      ),
                    ),
              ),
            );
          }),
        // Capture the records synchronously. A reader can yield while listing
        // a run, by which time the updater may have applied another batch.
        listing: () =>
          topRuns(updater.current()).map((run) => ({
            run,
            facts: updater.record(run.id),
          })),
      };
    }),
  );
}

/**
 * A session's view built where its store is not: a webview, a renderer, a
 * client of another process. The caller serves `SessionInputs` from its
 * transport, in the order the store's reader produced them; the layer runs
 * the same updater over them a session runs over its store, and `subscribe`
 * names the aggregates each of the caller's ports wants transcripts for (an
 * empty set removes the port).
 */
export class RemoteSessionView extends Context.Service<
  RemoteSessionView,
  {
    /** The current view. */
    readonly current: () => SessionView;
    /** The current view, then every later one; as
     *  `SessionViewService.changes`, it ends, or dies, with the updates. */
    readonly changes: Stream.Stream<SessionView>;
    /** Subscribe `set`'s transcripts for the caller's scope; the handle
     *  replaces the set. */
    readonly subscribe: SubscribeTranscripts;
  }
>()('@texra-ai/worldline/session/RemoteSessionView') {
  /** Fresh: two views never share an updater, even in one memo map. */
  static readonly layer: Layer.Layer<RemoteSessionView, never, SessionInputs> =
    Layer.fresh(
      Layer.effect(
        RemoteSessionView,
        Effect.gen(function* () {
          const { ref, changes } = yield* SessionViewService;
          const subscriptions = yield* TranscriptSubscriptions;
          return {
            current: () => SubscriptionRef.getUnsafe(ref),
            changes,
            subscribe: subscriptions.subscribe,
          };
        }),
      ).pipe(
        Layer.provide(
          SessionViewService.layer.pipe(
            Layer.provideMerge(TranscriptSubscriptions.layer),
          ),
        ),
      ),
    );
}

/**
 * A session's view as its runs and readers take it (`SessionViewAccess`): the
 * current view, the replay it is built from, the transcript subscriptions
 * that decide which transcripts it holds, and the local runtime state it
 * applies beside the rows.
 * Once the session's publisher has closed (`SessionEvents.closed`), a
 * subscription or a mark writes nothing.
 */
export const makeSessionViewAccess = Effect.fn(
  'SessionView.makeSessionViewAccess',
)(function* (): Effect.fn.Return<
  SessionViewAccessShape,
  DatabaseReadFailed,
  | Scope.Scope
  | SessionViewService
  | SessionInputs
  | TranscriptSubscriptions
  | SessionEvents
> {
  const { closed, head } = yield* SessionEvents;
  const { ref, changes, applied, listing } = yield* SessionViewService;
  const latest = Effect.suspend(() => applied(head()));
  const inputs = yield* SessionInputs;
  const subscriptions = yield* TranscriptSubscriptions;
  const snapshot = Effect.fnUntraced(function* (runIds: readonly RunId[]) {
    const replay = yield* Stream.runHead(
      inputs.read({
        aggregates: runIds.map((id) => ({ id, fromSeq: 0 })),
        cursor: 0,
      }),
    );
    if (Option.isNone(replay))
      return yield* Effect.die(
        new Error('Session input read produced no replay'),
      );
    return makeSessionViewUpdater().apply(replay.value);
  });
  return {
    current: () => SubscriptionRef.getUnsafe(ref),
    changes,
    run: (runId) => SubscriptionRef.getUnsafe(ref).runs.get(runId),
    latest,
    read: snapshot,
    listing: Effect.map(latest, listing),
    inputs: inputs.read,
    // A session whose doors shut takes no new set; a release after the
    // close only updates the table nothing reads any more.
    subscribe: (set) =>
      Effect.suspend(() =>
        closed()
          ? Effect.succeed<TranscriptInterest>({ set: () => Effect.void })
          : Effect.map(
              subscriptions.subscribe(set),
              (held): TranscriptInterest => ({
                set: (next) =>
                  Effect.suspend(() =>
                    closed() ? Effect.void : held.set(next),
                  ),
              }),
            ),
      ),
  };
});
