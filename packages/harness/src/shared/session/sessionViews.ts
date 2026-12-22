// Third-party imports
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  HashMap,
  Iterable,
  Latch,
  Option,
  Queue,
  type Scope,
  Stream,
} from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';

// Local imports - session
import {
  type CommitOrdinal,
  type RunId,
  type SessionSubscription,
  type SessionViewInput,
} from '@shared/schemas';
import type { SessionEventsShape } from './sessionEvents';
import {
  atRest,
  atTurnEnd,
  hasNews,
  outcomeOf,
  runViewOf,
  type Attention,
  type PendingRequest,
  type RunView,
  type SessionListing,
  type SessionView,
} from './sessionView';
import {
  makeSessionViewUpdater,
  type SessionViewUpdater,
} from './sessionViewUpdate';

/**
 * Read once at subscription and again after any matching change. A reader
 * consumes the latest value, even if a hundred writes came while it was
 * busy. Returning undefined ends the stream after that last value.
 */
export function watchLatest<A>(
  changes: Reactivity.Reactivity,
  keys: readonly string[],
  read: () => A | undefined,
) {
  return Stream.unwrap(
    Effect.gen(function* () {
      const ready = Latch.makeUnsafe();
      let next: A | undefined;
      let done = false;
      const publish = () => {
        if (done) return;
        const value = read();
        if (value === undefined) done = true;
        else next = value;
        Latch.openUnsafe(ready);
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          publish();
          return changes.registerUnsafe(keys, publish);
        }),
        (remove) => Effect.sync(remove),
      );
      return Stream.fromEffectRepeat(
        Effect.andThen(ready.await, () => {
          if (next === undefined) return Effect.fail(Cause.Done());
          const value = next;
          next = undefined;
          if (!done) Latch.closeUnsafe(ready);
          return Effect.succeed(value);
        }),
      );
    }),
  );
}

/** An initial replay followed by complete batches in commit order. */
export type WatchSession = (
  subscription: SessionSubscription,
) => Stream.Stream<readonly SessionViewInput[]>;

// Hold only the last two sets of affected ids. A reader that missed a
// boundary looks at all current runs once. Streaming text cannot break
// the link between two successive ends.
interface TurnBatch {
  readonly ids: ReadonlySet<RunId>;
  readonly prior: ReadonlySet<RunId> | undefined;
}

interface TurnRead extends Pick<SessionView, 'historyId' | 'listing'> {
  readonly turns: TurnBatch | undefined;
}

function* turnEnds(
  { listing, turns }: TurnRead,
  previous: TurnRead,
): Generator<RunView> {
  if (!turns || previous.turns === turns) return;
  const runs =
    turns.ids.size && previous.turns?.ids === turns.prior
      ? Iterable.map(turns.ids, (id) => runViewOf(listing, id))
      : HashMap.values(listing.runs);
  for (const run of runs) if (run && atTurnEnd(run)) yield run;
}

function attention([prior, next]: readonly [
  Option.Option<TurnRead>,
  TurnRead,
]): Attention | undefined {
  const previous = Option.getOrUndefined(prior);
  const view = next.listing;
  // A replacement history has its own tasks. Its first listing updates
  // the badge, but none of its existing requests or results is news.
  if (!previous || previous.historyId !== next.historyId)
    return { listing: view, arrived: [], finished: [] };
  const beforeListing = previous.listing;
  let arrived: readonly PendingRequest[] = [];
  if (view.requests !== beforeListing.requests && view.requests.length) {
    const known = new Set(beforeListing.requests.map((r) => r.requestId));
    arrived = view.requests.filter((request) => !known.has(request.requestId));
  }
  const finished: RunView[] = [];
  for (const run of turnEnds(next, previous)) {
    const before = runViewOf(beforeListing, run.id);
    // A single batch can cover another whole turn between two waits.
    const sameActivation =
      before?.activation === run.activation &&
      before.createdAt === run.createdAt;
    if (
      sameActivation &&
      before.standing.kind === 'waiting' &&
      before.forkPoint === run.forkPoint
    )
      continue;
    const outcome = outcomeOf(run);
    if (
      hasNews(run) &&
      (outcome === null || !sameActivation || outcome !== outcomeOf(before))
    )
      finished.push(run);
  }
  if (view.requests === beforeListing.requests && !finished.length)
    return undefined;
  return {
    listing: view,
    arrived,
    finished: finished.sort((a, b) => a.createdAt - b.createdAt),
  };
}

/** One session's live view. Readers share the union of their transcript sets. */
export interface LiveSessionView {
  /** The latest snapshot published here. */
  readonly current: () => SessionView;
  /** The first complete snapshot, then changes to the listing or the
   *  selected transcripts. A slow reader receives the latest complete
   *  change. A cursor advance alone wakes only its waiters. */
  readonly changes: Stream.Stream<SessionView>;
  /** The initial task list, then the latest summaries, control and approvals
   *  when these change. Text alone and unrelated writes leave it undisturbed. */
  readonly listings: Stream.Stream<SessionListing>;
  /** A complete listing on entry, then when one of the named summaries,
   *  local holders or their requests changes. Includes creation and removal. */
  readonly listingsFor: (
    ids: readonly RunId[],
  ) => Stream.Stream<SessionListing>;
  /** The initial listing and its commit, then changes to holders, requests,
   *  held runs and their trees' spending. A holder can precede its start. */
  readonly activity: Stream.Stream<Pick<SessionView, 'listing' | 'cursor'>>;
  /** All currently answerable requests, including the initial empty list. */
  readonly requests: Stream.Stream<SessionListing['requests']>;
  /** The first listing without announcements, then changes to answerable
   *  requests and to runs finishing a turn. A cancelled turn is silent. */
  readonly attention: Stream.Stream<Attention>;
  /** The run once it is at rest: between turns, with every message it was
   *  sent read (`atRest`). Called after a send is answered, it waits for the
   *  turn that answers the message. Undefined once the run is gone, or when
   *  the session closes first. */
  readonly rest: (runId: RunId) => Effect.Effect<RunView | undefined>;
  /** Subscribe for the caller's scope. The handle replaces just this caller's set. */
  readonly subscribe: SubscribeTranscripts;
}

/** The reader is shared with the host. Record lookups and the queries
 * used by the running session remain private. */
export interface SessionViewAccessShape {
  readonly reader: LiveSessionView &
    Pick<SessionEventsShape, 'head' | 'eventBatches'> & {
      readonly historyId: string;
      readonly watch: WatchSession;
      readonly applied: (commit: CommitOrdinal) => Effect.Effect<SessionView>;
      read(runIds: readonly RunId[]): Effect.Effect<SessionView>;
    };
  /** Listings with a reached cap and open work under it. */
  readonly capped: Stream.Stream<SessionListing>;
  /** Stop before the first snapshot outside a run's activation. */
  readonly whileCurrent: (
    id: RunId,
    belongs: (view: SessionView) => boolean,
  ) => Stream.Stream<SessionView>;
  readonly latest: Effect.Effect<SessionListing>;
  run(runId: RunId): RunView | undefined;
  readonly record: SessionViewUpdater['record'];
  /** Select the page and its surrounding listing at the same commit. */
  runPage(
    offset: number,
    limit: number,
  ): Effect.Effect<ReturnType<SessionViewUpdater['runPage']>>;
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

/** Pair each complete read with the view it produced. Each consumer starts with a fresh
 *  updater, so a replay cannot share state with an earlier subscription. */
export const sessionViews = <E, R>(
  reads: Stream.Stream<readonly SessionViewInput[], E, R>,
): Stream.Stream<
  { readonly view: SessionView; readonly inputs: readonly SessionViewInput[] },
  E,
  R
> =>
  Stream.suspend(() => {
    const { apply } = makeSessionViewUpdater();
    return Stream.map(reads, (inputs) => ({
      view: apply(inputs).view,
      inputs,
    }));
  });

/**
 * Open a live view over a transport for the caller's scope. Changing the
 * selected transcripts restarts the watch from the last complete batch.
 * Each call owns an independent view, even on the same connection.
 * `applied` waits for a position that this reader will receive, for example
 * the listing position of a completed task. An unrelated store commit can
 * be absent from this watch. A wait bound to a history counts only its commits.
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
  cursor: (historyId?: string) => CommitOrdinal | undefined,
) {
  let pending: Deferred.Deferred<void> | undefined;
  const through = (
    commit: CommitOrdinal,
    historyId?: string,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      const current = cursor(historyId);
      if (current !== undefined && current >= commit) return Effect.void;
      pending ??= Deferred.makeUnsafe();
      return Effect.andThen(Deferred.await(pending), () =>
        through(commit, historyId),
      );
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
  const { current, apply, subscription, ...queries } = makeSessionViewUpdater();
  const initial = current();
  const views = yield* Reactivity.make;
  const commits = commitWaiter('view', (historyId) => {
    const view = current();
    if (historyId !== undefined && view.historyId !== historyId)
      return undefined;
    return view === initial ? undefined : view.cursor;
  });
  let stopped: Exit.Exit<void> | undefined;
  let turns: TurnBatch | undefined;
  const summary = (id: RunId) => 'run/' + id;
  const transcript = (id: RunId) => 'text/' + id;
  // Apply each complete batch inside its watch. A batch queued across
  // switchMap could remove a transcript after the next watch had already
  // used its sequence to skip the rows needed to rebuild it.
  const consume = (batch: readonly SessionViewInput[]) =>
    Effect.sync(() => {
      const previous = current();
      const {
        view: value,
        reset,
        changed,
        transcripts,
        turns: ids,
        activity,
      } = apply(batch);
      if (value === previous) return;
      if (ids) turns = { ids, prior: turns?.ids };
      const before = previous.listing;
      const { listing } = value;
      // The first complete batch of a history releases every reader,
      // including an observer of a run absent from the new history.
      // Later batches name the facts they changed.
      if (previous === initial || reset) views.invalidateUnsafe(['initial']);
      else if (listing !== before || transcripts) {
        const keys = ['view'];
        if (ids) keys.push('turns');
        if (listing !== before) {
          keys.push('listing');
          if (activity) keys.push('activity');
          // A capped parent can end with open children. When the last
          // cap clears, replace any snapshot a slow reader has yet to take.
          if (listing.atCap.size || before.atCap.size) keys.push('caps');
          if (changed) for (const id of changed) keys.push(summary(id));
          if (before.requests !== listing.requests) keys.push('requests');
        }
        if (transcripts)
          for (const id of transcripts) keys.push(transcript(id));
        views.invalidateUnsafe(keys);
      }
      if (previous === initial || reset || previous.cursor !== value.cursor)
        commits.advance();
    });
  const updating = yield* Effect.forkScoped(
    Stream.fromQueue(changed).pipe(
      Stream.map(() => new Set(Iterable.flatMap(selections, (s) => s.ids))),
      Stream.changes,
      Stream.switchMap((ids) =>
        Stream.suspend(() =>
          Stream.fromEffectDrain(
            Stream.runForEach(watch(subscription(ids)), consume),
          ),
        ),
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
    stopped =
      Exit.isFailure(exit) && !Cause.hasInterruptsOnly(exit.cause)
        ? exit
        : Exit.void;
    commits.stop(stopped);
    views.invalidateUnsafe(['stopped']);
  });

  // A slow reader needs just the latest complete snapshot. Test the end of
  // an activation here, before replacing the pending snapshot, so a resume
  // cannot displace the outcome the reader has yet to take.
  const snapshots = <A extends object>(
    keys: readonly string[],
    select: (view: SessionView) => A | undefined,
  ) =>
    watchLatest(views, [...keys, 'initial', 'stopped'], () => {
      if (stopped) return undefined;
      const view = current();
      return view === initial ? null : select(view);
    }).pipe(
      Stream.filter((value): value is A => value !== null),
      Stream.onEnd(Effect.suspend(() => stopped ?? Effect.void)),
    );
  const whileCurrent: SessionViewAccessShape['whileCurrent'] = (id, belongs) =>
    snapshots([summary(id), transcript(id)], (view) =>
      belongs(view) ? view : undefined,
    );
  const boundary = ({ listing, historyId }: SessionView) => ({
    listing,
    historyId,
    turns,
  });
  const reader: LiveSessionView = {
    current,
    changes: snapshots(['view'], (view) => view),
    listings: snapshots(['listing'], (view) => view.listing),
    listingsFor: (ids) => snapshots(ids.map(summary), (view) => view.listing),
    activity: snapshots(['activity'], ({ listing, cursor }) => ({
      listing,
      cursor,
    })),
    requests: snapshots(['requests'], (view) => view.listing.requests),
    attention: snapshots(['turns', 'requests'], boundary).pipe(
      Stream.zipWithPrevious,
      Stream.map(attention),
      Stream.filter((change) => change !== undefined),
    ),
    rest: (id) =>
      snapshots([summary(id)], (view) => view.listing).pipe(
        Stream.map((listing) => runViewOf(listing, id)),
        Stream.filter((run) => run === undefined || atRest(run)),
        Stream.runHead,
        Effect.map(Option.getOrUndefined),
      ),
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
  const applied = (commit: CommitOrdinal, historyId?: string) =>
    Effect.map(commits.through(commit, historyId), current);
  const capped = snapshots(['caps'], (view) => view.listing).pipe(
    Stream.filter((view) => view.atCap.size > 0),
  );
  return { reader, applied, whileCurrent, capped, ...queries };
});
