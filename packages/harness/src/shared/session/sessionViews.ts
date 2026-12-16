// Third-party imports
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Iterable,
  HashMap,
  Option,
  PubSub,
  Queue,
  type Scope,
  Stream,
} from 'effect';

// Local imports - session
import type {
  CommitOrdinal,
  RunId,
  SessionSubscription,
  SessionViewInput,
} from '@shared/schemas';
import type { RunView, SessionListing, SessionView } from './sessionView';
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
  /** The first complete snapshot, then changes to the listing or the
   *  selected transcripts. A cursor advance alone wakes only its waiters. */
  readonly changes: Stream.Stream<SessionView>;
  /** The initial task list, then only changes to summaries, control or approvals.
   *  Live text and the progress of unrelated writes leave it undisturbed. */
  readonly listings: Stream.Stream<SessionListing>;
  /** Subscribe for the caller's scope. The handle replaces just this caller's set. */
  readonly subscribe: SubscribeTranscripts;
}

/** The local reader can also wait for a particular write and access its stored records. */
export interface SessionViewAccessShape extends LiveSessionView {
  readonly watch: WatchSession;
  readonly applied: (commit: CommitOrdinal) => Effect.Effect<SessionView>;
  readonly latest: Effect.Effect<SessionListing>;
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
 * `applied` waits for a position that this reader will receive, for example
 * the listing position of a completed task. An unrelated store commit can
 * be absent from this watch.
 */
export const openSessionView = (watch: WatchSession) =>
  Effect.map(
    observeSession(watch, () => false),
    ({ reader, applied }) => ({ ...reader, applied }),
  );

/**
 * Writers and the presenter often await the same commit. All waiters share
 * a signal until the cursor advances. A waiting fiber takes its reference
 * to the signal in the same step as the cursor check, so a change between
 * the check and the wait cannot be missed.
 */
export function commitWaiter(
  name: string,
  cursor: () => CommitOrdinal | undefined,
) {
  let pending: Deferred.Deferred<void> | undefined;
  const through = (commit: CommitOrdinal): Effect.Effect<void> =>
    Effect.suspend(() => {
      const current = cursor();
      if (current !== undefined && current >= commit) return Effect.void;
      pending ??= Deferred.makeUnsafe();
      return Effect.andThen(Deferred.await(pending), () => through(commit));
    });
  return {
    through,
    advance: () => {
      if (!pending) return;
      const signal = pending;
      pending = undefined;
      Deferred.doneUnsafe(signal, Effect.void);
    },
    stop: (end: Exit.Exit<void>) => {
      pending ??= Deferred.makeUnsafe();
      const stopped = new Error(
        `Session ${name} stopped before applying a commit`,
      );
      Deferred.doneUnsafe(
        pending,
        Exit.isFailure(end) ? end : Effect.die(stopped),
      );
    },
  };
}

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
  const current = updater.current;
  const initial = current();
  const views = yield* PubSub.unbounded<SessionView>({ replay: 1 });
  const listings = yield* PubSub.unbounded<SessionListing>({ replay: 1 });
  const commits = commitWaiter('view', () => {
    const view = current();
    return view === initial ? undefined : view.cursor;
  });
  const stopped = yield* Deferred.make<void>();
  // Apply each complete batch inside its watch. A batch queued across
  // switchMap could remove a transcript after the next watch had already
  // used its sequence to skip the rows needed to rebuild it.
  const consume = (batch: readonly SessionViewInput[]) =>
    Effect.sync(() => {
      const previous = current();
      const value = updater.apply(batch);
      if (value === previous) return;
      // The sole writer publishes both views of this batch before a
      // waiter can subscribe, including the first empty listing.
      const listed = previous === initial || value.listing !== previous.listing;
      if (
        listed ||
        previous.transcripts !== value.transcripts ||
        previous.transcriptSeq !== value.transcriptSeq
      )
        PubSub.publishUnsafe(views, value);
      if (listed) PubSub.publishUnsafe(listings, value.listing);
      if (previous === initial || previous.cursor !== value.cursor)
        commits.advance();
    });
  const updating = yield* Effect.forkScoped(
    Stream.fromQueue(changed).pipe(
      Stream.map(() => new Set(Iterable.flatMap(selections, (s) => s.ids))),
      Stream.changes,
      Stream.switchMap((ids) =>
        Stream.suspend(() => {
          const view = current();
          return Stream.fromEffectDrain(
            Stream.runForEach(
              watch({
                aggregates: Array.from(ids, (id) => ({
                  id,
                  fromSeq:
                    (Option.getOrUndefined(
                      HashMap.get(view.transcriptSeq, id),
                    ) ?? -1) + 1,
                })),
                cursor: view.cursor,
              }),
              consume,
            ),
          );
        }),
      ),
      Stream.runDrain,
      Effect.tapDefect((defect) =>
        Effect.logError('Session view stopped updating').pipe(
          Effect.annotateLogs({ data: defect }),
        ),
      ),
    ),
  );
  // A defect reaches every reader. Closing the scope ends streams normally
  // but cannot satisfy an outstanding commit.
  updating.addObserver((exit) => {
    const end =
      Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
        ? exit
        : Exit.void;
    Deferred.doneUnsafe(stopped, end);
    commits.stop(end);
  });

  const untilStopped = Stream.interruptWhen(Deferred.await(stopped));
  const reader: LiveSessionView = {
    current,
    changes: Stream.fromPubSub(views).pipe(untilStopped),
    listings: Stream.fromPubSub(listings).pipe(untilStopped),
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
    Effect.map(commits.through(commit), current);
  return { reader, applied, record: updater.record };
});
