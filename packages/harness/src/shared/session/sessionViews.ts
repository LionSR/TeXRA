// Third-party imports
import {
  Cause,
  Effect,
  Exit,
  Fiber,
  Iterable,
  Option,
  Queue,
  type Scope,
  Stream,
  SubscriptionRef,
} from 'effect';

// Local imports - session
import type {
  CommitOrdinal,
  RunId,
  SessionSubscription,
  SessionViewInput,
} from '@shared/schemas';
import type { RunView, SessionView } from './sessionView';
import {
  makeSessionViewUpdater,
  type SessionViewUpdater,
} from './sessionViewUpdate';

/** An initial replay followed by complete batches in commit order. */
export type WatchSession = (
  subscription: SessionSubscription,
) => Stream.Stream<readonly SessionViewInput[]>;

/** One session's live view. Readers share the union of their transcript sets. */
export interface LiveSessionView {
  /** The latest snapshot published here. */
  readonly current: () => SessionView;
  /** The first complete snapshot, then every change until the session closes. */
  readonly changes: Stream.Stream<SessionView>;
  /** Subscribe for the caller's scope. The handle replaces just this caller's set. */
  readonly subscribe: SubscribeTranscripts;
}

/** The local reader can also wait for a particular write and access its stored records. */
export interface SessionViewAccessShape extends LiveSessionView {
  readonly watch: WatchSession;
  readonly applied: (commit: CommitOrdinal) => Effect.Effect<SessionView>;
  readonly latest: Effect.Effect<SessionView>;
  run(runId: RunId): RunView | undefined;
  read(runIds: readonly RunId[]): Effect.Effect<SessionView>;
  readonly record: SessionViewUpdater['record'];
}

/** One subscriber's transcript set, held for the scope that subscribed it. */
export interface TranscriptInterest {
  /** Replace the set. */
  readonly set: (next: readonly RunId[]) => Effect.Effect<void>;
}

/**
 * Select runs for the caller's scope. All readers of the same run share
 * one complete transcript and one position in its history.
 */
export type SubscribeTranscripts = (
  ids: readonly RunId[],
) => Effect.Effect<TranscriptInterest, never, Scope.Scope>;

/** Build one view per complete read. Each consumer starts with a fresh
 *  updater, so a replay cannot share state with an earlier subscription. */
export const sessionViews = <E, R>(
  reads: Stream.Stream<readonly SessionViewInput[], E, R>,
): Stream.Stream<SessionView, E, R> =>
  Stream.suspend(() => Stream.map(reads, makeSessionViewUpdater().apply));

/**
 * Open a live view over a transport for the caller's scope. Changing the
 * selected transcripts restarts the watch from the last complete batch.
 * Each call owns an independent view, even on the same connection.
 */
export const openSessionView = (watch: WatchSession) =>
  Effect.map(
    observeSession(watch, () => false),
    ({ reader }) => reader,
  );

/** Local writers also need to know when their commit is visible. The
 * publisher closes before the last readers leave, so a change of selection
 * after that point must not start another read. */
export const observeSession = Effect.fn('observeSession')(function* (
  watch: WatchSession,
  closed: () => boolean,
) {
  // The queue carries only a wake-up. A single read can pick up all the
  // selections made together, for example when a list of runs opens.
  const selections = new Set<{ ids: readonly RunId[] }>();
  const changed = yield* Queue.sliding<void>(1);
  const notify = () => {
    if (!closed()) Queue.offerUnsafe(changed, undefined);
  };
  yield* Queue.offer(changed, undefined);
  const updater = makeSessionViewUpdater();
  const initial = updater.current();
  const ref = yield* SubscriptionRef.make(initial);
  const current = () => SubscriptionRef.getUnsafe(ref);
  const updating = yield* Effect.forkScoped(
    Stream.fromQueue(changed).pipe(
      Stream.map(() => new Set(Iterable.flatMap(selections, (s) => s.ids))),
      Stream.changes,
      Stream.switchMap((ids) =>
        Stream.suspend(() => {
          const view = current();
          return watch({
            aggregates: Array.from(ids, (id) => ({
              id,
              fromSeq: (view.transcriptSeq.get(id) ?? -1) + 1,
            })),
            cursor: view.cursor,
          });
        }),
      ),
      // Replay arrives as one batch, so an incomplete or superseded read
      // never reaches the updater.
      Stream.runForEach((batch) =>
        SubscriptionRef.update(ref, () => updater.apply(batch)),
      ),
      Effect.tapDefect((defect) =>
        Effect.logError('Session view stopped updating').pipe(
          Effect.annotateLogs({ data: defect }),
        ),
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

  const reader: LiveSessionView = {
    current,
    changes,
    subscribe: Effect.fnUntraced(function* (ids) {
      const selection = { ids };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          selections.add(selection);
          notify();
        }),
        () =>
          Effect.sync(() => {
            selections.delete(selection);
            notify();
          }),
      );
      return {
        set: (next) =>
          Effect.sync(() => {
            if (!selections.has(selection)) return;
            selection.ids = next;
            notify();
          }),
      };
    }),
  };
  const applied = (commit: CommitOrdinal) =>
    Effect.suspend(() => {
      const view = current();
      if (view !== initial && view.cursor >= commit)
        return Effect.succeed(view);
      return changes.pipe(
        Stream.filter(({ cursor }) => cursor >= commit),
        Stream.runHead,
        Effect.map(
          Option.getOrThrowWith(
            () => new Error('Session view stopped before applying a commit'),
          ),
        ),
      );
    });
  return { reader, applied, record: updater.record };
});
