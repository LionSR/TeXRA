/** One session's store-facing owner: the log (`SessionLog`, the one
 *  transaction door with its reads and each run's trace), over the
 *  root's publisher and database.
 *
 *  "Published" means applied: a transaction returns once the session's view
 *  has applied every commit it made, so a caller that reads the view next
 *  sees what it wrote. "Finished" also waits for any edits and failures
 *  up to that commit to reach the host. */
import { Effect, Exit, Stream } from 'effect';

import type { CommitOrdinal, RunId } from '@shared/schemas';
import type { RunLive } from '@agent/runtime/runRegistry';
import {
  Database,
  DatabaseAggregateClosed,
  type DatabaseWriteFailed,
  RunChanged,
} from '@shared/session/database';
import {
  InPublisherJob,
  SessionEvents,
  type Append,
  type SessionNotice,
  type NonStateDraft,
} from '@shared/session/sessionEvents';
import { inRunTree, runViewOf } from '@shared/session/sessionView';
import { commitMark } from '@shared/session/sessionViews';
import type { RunRows } from '@shared/session/runRowsShape';
import type { SessionLogShape } from '@shared/session/sessionLog';

import { makeRunTrace } from './runTrace';
import { SessionViewAccess } from '@shared/session/runHistory';
import { deletionCollector } from './deletionCleanup';

/** Open the log and its one presenter at the same commit. */
export const makeSessionStore = Effect.fn('sessionStore.makeSessionStore')(
  function* (storage: string) {
    const events = yield* SessionEvents;
    const database = yield* Database;
    const view = yield* SessionViewAccess;
    const opened = events.head();
    const presenter = yield* commitMark('presenter', opened);
    /** One transaction on the publisher, returned once the view applied its
     *  own last commit, never another job's: one that appended nothing
     *  returns at once. */
    const transact = <A, E>(
      job: (append: Append) => Effect.Effect<A, E>,
    ): Effect.Effect<A, E | DatabaseAggregateClosed | DatabaseWriteFailed> =>
      Effect.flatMap(events.transact(job), ({ value, through }) =>
        through === null
          ? Effect.succeed(value)
          : Effect.as(view.reader.applied(through), value),
      );
    // With no further notice pending, the view alone determines readiness.
    const shown = (commit: CommitOrdinal) =>
      Effect.andThen(view.reader.applied(commit), () =>
        presenter.through(Math.min(commit, events.noticeHead())),
      );
    const advance = (through: CommitOrdinal) =>
      Effect.flatMap(presenter.cursor, (presented) =>
        through > presented ? presenter.move(through) : Effect.void,
      );
    const deletions = yield* deletionCollector(storage);
    /** Wait until the host heard of this tree's edits and failures: the
     *  presenter still needs the old working directory and launch edge,
     *  which the deletion takes. Answers the last batch it checked, those of
     *  other trees included. */
    const presentedUnder = Effect.fnUntraced(function* (id: RunId) {
      const from = yield* presenter.cursor;
      const through = events.noticeHead();
      if (from >= through) return through;
      const { listing } = yield* view.reader.applied(through);
      const last = yield* events.notices(from).pipe(
        Stream.takeUntil((batch) => batch.through >= through),
        Stream.runFold(
          () => from,
          (latest, { rows }) =>
            rows.findLast(
              ({ runId, commit }) =>
                commit <= through &&
                inRunTree(listing, runViewOf(listing, runId), id),
            )?.commit ?? latest,
        ),
      );
      yield* presenter.through(last);
      return through;
    });
    const log: SessionLogShape = {
      ...database.reads,
      persistent: database.persistent,
      movedAside: database.movedAside,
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
      ...(yield* makeRunTrace(storage, events)),
      drained: Effect.suspend(() => shown(events.head())),
      presented: shown,
      now: events.head,
      // A transaction must see its own uncommitted writes. Outside a job
      // the view already keeps this record, including each plugin fact.
      facts: (id) =>
        Effect.flatMap(InPublisherJob, (writing) =>
          writing
            ? database.reads.facts(id)
            : Effect.map(view.latest, () => {
                const record = view.record(id);
                return record?.start ? record : null;
              }),
        ),
      // Read the siblings from one listing. They are ordered by start commit.
      childRecords: (id, after, through) =>
        Effect.map(view.latest, () => {
          const children: RunRows[] = [];
          for (const child of view.run(id)?.childIds ?? []) {
            const facts = view.record(child);
            if (!facts?.start) continue;
            if (facts.start.commit <= after) break;
            if (facts.start.commit <= through) children.push(facts);
          }
          return children;
        }),
      // The listing already includes every pending delivery. Only use it
      // at the latest listing, never in a job that can have uncommitted
      // input. A nonempty queue needs the messages behind the previews.
      inbox: (id) =>
        Effect.flatMap(InPublisherJob, (writing) => {
          if (
            !writing &&
            view.reader.current().cursor >= events.listingHead() &&
            view.run(id)?.queuedFollowUps.length === 0
          ) {
            const recorded = view.record(id);
            if (recorded?.start)
              return Effect.succeed({
                start: recorded.start,
                pausedAt: recorded.pausedAt,
                inputClosed: recorded.inputClosed,
                followUps: [],
              });
          }
          return database.reads.inbox(id);
        }),
      changed: events.changed,
      liveText: events.liveText,
      recentRows: events.recentRows,
      streamText: events.streamText,
      endStream: events.endStream,
    };
    /**
     * Delete the run that `startCommit` started, with its tree: commit its
     * deletion marker, then collect it, so the rows and directories are gone
     * when this answers. `exclusively` holds the run against a launch for one
     * step.
     */
    const removeRun = Effect.fnUntraced(function* (
      id: RunId,
      startCommit: CommitOrdinal,
      exclusively: <A, E>(
        step: Effect.Effect<A, E>,
      ) => Effect.Effect<A, E | RunLive>,
    ) {
      while (true) {
        // The wait does not hold the run, so a notice can arrive after it,
        // even one its parent wrote on resume: then check again.
        const checked = yield* presentedUnder(id);
        const marker = yield* exclusively(
          events
            .transact(
              Effect.fnUntraced(function* (append) {
                if (events.noticeHead() > checked) return undefined;
                const [target] = yield* database.aggregateState([id]);
                if (target === undefined || target.closed)
                  return yield* new DatabaseAggregateClosed({
                    aggregateId: id,
                  });
                if (target.startCommit !== startCommit)
                  return yield* new RunChanged({ aggregateId: id });
                const rows = yield* append([
                  { type: 'run.removed', aggregateId: id },
                ]);
                return rows.find((row) => row.type === 'run.removed');
              }),
            )
            .pipe(
              Effect.map(({ value }) => value),
              Effect.tap((committed) =>
                committed ? deletions.collect(committed) : Effect.void,
              ),
              // No interrupt between the commit and its collection.
              Effect.uninterruptible,
            ),
        );
        if (marker) return marker;
      }
    });
    return {
      log,
      removeRun,
      /** Collect the deletions an earlier session committed and did not. */
      collectPending: deletions.pending,
      present: <R>(
        show: (notice: SessionNotice) => Effect.Effect<void, never, R>,
      ) =>
        events.notices(opened).pipe(
          Stream.runForEach(
            Effect.fnUntraced(function* ({ rows, through }) {
              for (const notice of rows) {
                // A slow host must not hold up the result of an earlier run.
                yield* advance(notice.commit - 1);
                yield* view.reader.applied(notice.commit);
                yield* show(notice);
              }
              yield* advance(through);
            }),
          ),
          Effect.ensuring(presenter.end(Exit.void)),
        ),
    };
  },
);
