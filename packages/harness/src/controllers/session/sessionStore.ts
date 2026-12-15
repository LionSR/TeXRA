/** One session's store-facing owner: the log (`SessionLog`, the one
 *  transaction door with its reads and each run's trace), over the
 *  root's publisher and database.
 *
 *  "Published" means applied: a transaction returns once the session's view
 *  has applied every commit it made, so a caller that reads the view next
 *  sees what it wrote. The view and the presenter take the publisher's
 *  batches, published from what each job wrote; nothing here reads the store
 *  back. "Finished" waits further, for the presenter to run over a commit. */
import { Deferred, Effect, Option, Stream, SubscriptionRef } from 'effect';

import { type DisplayRow, type SessionRow } from '@shared/schemas';
import {
  Database,
  type DatabaseAggregateClosed,
  type DatabaseReadFailed,
  type DatabaseWriteFailed,
} from '@shared/session/database';
import {
  InPublisherJob,
  SessionEvents,
  type Append,
  type SessionEventsShape,
  type NonStateDraft,
} from '@shared/session/sessionEvents';
import { RUN_ROW_READS, type RunRowsRead } from '@shared/session/runRowReads';
import { RUN_STATE_ROW_TYPES } from '@shared/session/runState';
import type { SessionLogShape } from '@shared/session/sessionLog';

import { makeRunTrace } from './runTrace';
import { SessionViewAccess } from '@shared/session/runHistory';
import { SessionWorkspace } from './sessionWorkspace';

/** What the session layer composes a session from, beside the handle. The
 *  store is the one owner of the session's publisher: nothing else reaches
 *  its transactions. */
interface SessionStore {
  readonly log: SessionLogShape;
  /** Remove a run and its dependents, as the publisher's next job. */
  readonly removeRun: SessionEventsShape['removeRun'];
  /** Run `each` over every committed display row, in commit order, each
   *  batch once the view has applied it: the session's one presenter, which
   *  `log.drained` waits for, so `each` never waits on `drained`. It ends
   *  with the session's publisher, and fails if it could not read from the
   *  store a stretch it fell too far behind to be handed: rows nobody was
   *  shown must not pass for shown, so it stops there and `drained` fails
   *  from then on. */
  readonly present: <R>(
    each: (row: DisplayRow) => Effect.Effect<void, never, R>,
  ) => Effect.Effect<void, DatabaseReadFailed, R>;
}

/** Build the session's {@link SessionStore} in its scope, over the root's
 *  graph. */
export const makeSessionStore = Effect.fn('sessionStore.makeSessionStore')(
  function* (): Effect.fn.Return<
    SessionStore,
    never,
    SessionEvents | Database | SessionViewAccess | SessionWorkspace
  > {
    const { storage } = yield* SessionWorkspace;
    const events = yield* SessionEvents;
    const database = yield* Database;
    const view = yield* SessionViewAccess;
    // The presenter starts from the head as of now, before anything can
    // publish: every batch.
    const opened = events.head();
    const presented = yield* SubscriptionRef.make(opened);
    const presenterEnded = yield* Deferred.make<void>();
    /** One transaction on the publisher, returned once the view applied its
     *  own last commit, never another job's: one that appended nothing
     *  returns at once. */
    const transact = <A, E>(
      job: (append: Append) => Effect.Effect<A, E>,
    ): Effect.Effect<A, E | DatabaseAggregateClosed | DatabaseWriteFailed> =>
      Effect.flatMap(events.transact(job), ({ value, through }) =>
        through === null
          ? Effect.succeed(value)
          : Effect.as(view.applied(through), value),
      );
    /** The presenter ran past every job committed so far; its end fails
     *  only this. */
    const drained = Effect.suspend(() => {
      const commit = events.head();
      if (SubscriptionRef.getUnsafe(presented) >= commit) return Effect.void;
      return SubscriptionRef.changes(presented).pipe(
        Stream.interruptWhen(Deferred.await(presenterEnded)),
        Stream.filter((at) => at >= commit),
        Stream.runHead,
        Effect.flatMap((at) =>
          Option.isSome(at)
            ? Effect.void
            : Effect.die(
                new Error('Session presenter stopped before applying a commit'),
              ),
        ),
      );
    });
    const trace = makeRunTrace(storage, events);
    const log: SessionLogShape = {
      transact: <A, E>(
        work:
          | readonly NonStateDraft[]
          | ((append: Append) => Effect.Effect<A, E>),
      ) => {
        if (typeof work === 'function') return transact(work);
        return work.length === 0
          ? Effect.succeed([])
          : transact((append) => append(work));
      },
      publish: trace.publish,
      lost: trace.lost,
      drained,
      now: events.head,
      calls: database.readCalls,
      history: (id, through) =>
        database.readAggregate(id, RUN_STATE_ROW_TYPES, through),
      runRows: (id, read, through) => {
        const { kinds, fold } = RUN_ROW_READS[read];
        // cast: the store selects only the rows of the read's kinds, which
        // its fold takes; TypeScript cannot tie a generic key to its own
        // entry's parameter.
        return Effect.map(
          database.readAggregate(id, kinds, through),
          fold as (rows: readonly SessionRow[]) => RunRowsRead<typeof read>,
        );
      },
      blobs: database.readBlobs,
      inbox: database.readInbox,
      delivery: database.readDelivery,
      asking: database.readAsking,
      config: database.readConfig,
      result: database.readResult,
      spend: database.readSpend,
      last: database.readLast,
      workspaceFiles: database.readWorkspaceFiles,
      reusable: database.readReusable,
      // A transaction must see its own uncommitted writes. Outside a job
      // the view already keeps this record, including each plugin fact.
      facts: (id) =>
        Effect.flatMap(InPublisherJob, (writing) =>
          writing
            ? database.readRunRecord(id)
            : Effect.map(view.latest, () => {
                const record = view.record(id);
                return record?.start ? record : null;
              }),
        ),
      descendants: database.readDescendants,
      lifecycle: database.readLifecycle,
      display: database.readDisplayAggregate,
      transcripts: database.readTranscripts,
      changed: events.changed,
      tail: events.all,
      movedAside: database.movedAside,
    };
    return {
      log,
      removeRun: events.removeRun,
      present: (each) =>
        events.batches(opened).pipe(
          Stream.runForEach(({ rows, through }) =>
            view
              .applied(through)
              .pipe(
                Effect.andThen(Effect.forEach(rows, each, { discard: true })),
                Effect.andThen(SubscriptionRef.set(presented, through)),
              ),
          ),
          Effect.ensuring(Deferred.succeed(presenterEnded, undefined)),
        ),
    };
  },
);
