/**
 * The session event layer over its root's SQLite database. Each job commits
 * one transaction, then keeps the rows it wrote, in commit order, for the
 * session's readers. Listing and aggregate reads are finite; a tail reads
 * from the store what the publisher no longer keeps. What a reader is
 * handed beside the rows is held here too, written in the same turns: the
 * text its runs stream between those rows (`liveText.ts`) and what this
 * process knows of them. A reader is signalled only for the facts it follows.
 */
// Third-party imports
import {
  Array as Arr,
  Cause,
  Effect,
  FiberSet,
  Latch,
  Layer,
  Scheduler,
  Stream,
  SubscriptionRef,
} from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';

import { boundsLifecycle } from '@shared/session/runFacts';
import { withLogChannel } from '@logger/effectLog';
import { writeLogLine } from '@logger/logSink';
import {
  type CommitOrdinal,
  type DisplayRow,
  type LocalSnapshot,
  type SessionRow,
} from '@shared/schemas';
import {
  Database,
  type DatabaseReadFailed,
  type DatabaseWriteFailed,
} from '@shared/session/database';
import {
  emptyLiveText,
  withStreamEvent,
  withoutClosedText,
} from '@shared/session/liveText';
import {
  InPublisherJob,
  isListed,
  noticeOf,
  SessionEvents,
  type Append,
  type SessionNotice,
  type SessionEventsShape,
} from '@shared/session/sessionEvents';

const CHANNEL = 'sessionEvents';

/** The budget one session close spends waiting for its runs to end before it
 *  logs the ones still live (`Sessions.close`). A hung run
 *  must not wedge desktop quit, eat the extension's ~5s deactivate budget, or
 *  stall a CLI SIGTERM indefinitely. The closes of a process's sessions start
 *  together, so they finish under one deadline for the process, not one each. */
export const SESSION_CLOSE_DEADLINE_MS = 5_000;

/** The jobs whose rows the publisher keeps for its readers, newest last.
 *  Few, since they stay in memory while the session is open: a reader
 *  wakes within a few commits of each, and one further behind (it starts
 *  from an older position, or a long stretch of jobs ran before it did)
 *  reads the older commits from the store. */
const KEPT_COMMITS = 64;

/** A job that opened another would publish the inner one's rows before its
 *  own transaction committed. */
const reentered = Effect.die(
  new Error(
    'A publisher job opened another publication: append through the job instead',
  ),
);

/**
 * The publisher and public event readers over the root's database. Each
 * reader supplies its own starting position.
 *
 * A publication is one SQLite transaction (`Database.job`) and the
 * publication of its rows, run where it is called as one uninterrupted
 * turn: the driver is synchronous, a job awaits nothing, and the scheduler
 * does not take the fiber off in between. So the table's commit order and
 * the order subscribers see are the order of the calls, whichever fiber
 * made them, and no publication waits behind another. A job that fails
 * rolls back whole and publishes nothing. After {@link SessionEventsShape.close}
 * an awaited publication is the caller's defect and a detached one is
 * logged and dropped, as is a job that opens another.
 */
export const sessionEventsLayer = Layer.effect(
  SessionEvents,
  Effect.gen(function* () {
    const log = yield* Database;
    let head = yield* log.currentCommit;
    let listingHead = head;
    let noticeHead = head;
    let closed = false;
    // What the newest jobs wrote, one entry per job, each following the one
    // before with no commit between.
    const kept: {
      readonly from: CommitOrdinal;
      readonly through: CommitOrdinal;
      readonly rows: readonly DisplayRow[];
      readonly noticeBefore: CommitOrdinal;
    }[] = [];
    // What a reader is handed beside the rows.
    let liveText = emptyLiveText();
    let local: LocalSnapshot = { runsHere: [], requests: [] };
    // One signal per reader. A reader can be arbitrarily far behind without
    // retaining any rows or delaying another reader of the same changes.
    const changes = yield* Reactivity.make;
    const changed: SessionEventsShape['changed'] = (interest) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const keys =
            typeof interest === 'string'
              ? [interest]
              : 'transcripts' in interest
                ? [
                    interest.follow,
                    'local',
                    ...Array.from(
                      interest.transcripts,
                      (id) => `transcript/${id}`,
                    ),
                  ]
                : [`${interest.kind}/${interest.runId}`];
          const ready = Latch.makeUnsafe(true);
          yield* Effect.acquireRelease(
            Effect.sync(() =>
              changes.registerUnsafe([...keys, 'close'], () =>
                Latch.openUnsafe(ready),
              ),
            ),
            (remove) => Effect.sync(remove),
          );
          // Take the signal before reading the head, so a change between
          // this read and the next wait will already have opened the latch.
          return Stream.fromEffectRepeat(
            Effect.map(ready.await, () => {
              Latch.closeUnsafe(ready);
              return head;
            }),
          ).pipe(Stream.takeUntil(() => closed));
        }),
      );
    /** What a committed job wrote, kept in commit order. The live text
     *  those rows are done with goes in the same turn, so no reader is
     *  handed one without the other. */
    const publish = (rows: readonly SessionRow[]) =>
      Effect.sync(() => {
        const last = rows.at(-1);
        if (last === undefined) return;
        const display = log.displayRows(rows);
        if (kept.length === KEPT_COMMITS) kept.shift();
        kept.push({
          rows: display,
          from: head,
          through: last.commit,
          noticeBefore: noticeHead,
        });
        head = last.commit;
        liveText = withoutClosedText(liveText, display);
        const keys = ['commits'];
        // Reactivity delivers at most one signal per reader, including
        // readers that follow both the listing and this transcript.
        for (const row of display) {
          if (noticeHead !== head && noticeOf(row)) {
            noticeHead = head;
            keys.push('notices');
          }
          if (listingHead !== head && isListed(row)) {
            listingHead = head;
            keys.push('listing');
          }
          if (row.type === 'run.removed') {
            // A single deletion ends every reader of the removed family,
            // including one waiting for an end that was never written.
            for (const id of row.runIds)
              keys.push(`transcript/${id}`, `lifecycle/${id}`);
            continue;
          }
          keys.push(`transcript/${row.aggregateId}`);
          if (row.type === 'followup.queued')
            keys.push(`input/${row.aggregateId}`);
          else if (boundsLifecycle(row))
            keys.push(`lifecycle/${row.aggregateId}`);
        }
        changes.invalidateUnsafe(keys);
      });
    // Coverage comes from the commits of each job. Some jobs produce
    // no display rows and one commit can produce several.
    const oldest = () => kept[0]?.from ?? head;
    const retained = (after: CommitOrdinal, through: CommitOrdinal) => {
      const latest = kept.at(-1);
      if (latest?.from === after && latest.through === through)
        return latest.rows;
      return kept
        .filter((job) => job.through > after && job.from < through)
        .flatMap((job) =>
          job.from >= after && job.through <= through
            ? job.rows
            : job.rows.filter(
                (row) => row.commit > after && row.commit <= through,
              ),
        );
    };
    /** One job: its transaction, then the publication of what it wrote, in
     *  one turn. A rolled-back job publishes nothing, and a commit is never
     *  left unpublished by an interrupt. */
    const commit = <A, E>(
      job: (append: Append, appended: SessionRow[]) => Effect.Effect<A, E>,
    ): Effect.Effect<A, E | DatabaseWriteFailed> =>
      Effect.suspend(() => {
        const appended: SessionRow[] = [];
        // Both of `appendAll`'s rejections (a closed aggregate, a failed
        // write) pass through typed, not as defects.
        const append: Append = (events) =>
          Effect.tap(log.appendAll(events), (rows) =>
            Effect.sync(() => appended.push(...rows)),
          );
        return log
          .job(
            Effect.suspend(() => {
              // A transaction run again starts from no rows.
              appended.length = 0;
              return job(append, appended);
            }),
          )
          .pipe(
            Effect.tap(() => publish(appended)),
            Effect.uninterruptible,
            Effect.provideService(Scheduler.PreventSchedulerYield, true),
          );
      });
    /** `work`, unless the session events has closed or a job is asking: decided in
     *  the same uninterrupted turn that runs it, so a close cannot land
     *  between the answer and the transaction. */
    const awaited = <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> =>
      Effect.gen(function* () {
        if (closed) {
          return yield* Effect.die(
            new Error('Session publication after the session events closed'),
          );
        }
        if (yield* InPublisherJob) return yield* reentered;
        return yield* work;
      }).pipe(Effect.provideService(Scheduler.PreventSchedulerYield, true));
    // The tails end with the session events, each after one more step.
    const close = Effect.sync(() => {
      if (closed) return;
      closed = true;
      changes.invalidateUnsafe(['close']);
    });
    yield* Effect.addFinalizer(() => close);
    // How the synchronous door runs a job: the fiber starts in the call and,
    // awaiting nothing, has finished when the call returns.
    const run = yield* FiberSet.makeRuntime<never>();
    const transact: SessionEventsShape['transact'] = (job) =>
      awaited(
        commit((append, appended) =>
          Effect.map(job(append), (value) => ({
            value,
            through: appended.at(-1)?.commit ?? null,
          })),
        ),
      );
    const removeRun: SessionEventsShape['removeRun'] = (
      id,
      expectedStartCommit,
    ) =>
      awaited(
        commit((_, appended) =>
          Effect.map(log.runRemoval(id, expectedStartCommit), (rows) => {
            const [marker] = rows;
            if (marker?.type !== 'run.removed')
              throw new Error(`The removal of ${id} wrote no deletion marker`);
            appended.push(...rows);
            return marker;
          }),
        ),
      );
    const detach: SessionEventsShape['detach'] = (job, failed) => {
      // Direct sink write: `detach` is the synchronous door for producers
      // with no fiber.
      if (closed) {
        writeLogLine(
          CHANNEL,
          'Session publication dropped: the session events have closed',
        );
        return;
      }
      const fiber = run(
        commit(job).pipe(
          Effect.catchCause((cause) =>
            Effect.logError('Session publication failed').pipe(
              Effect.annotateLogs({ data: cause }),
              withLogChannel(CHANNEL),
              Effect.andThen(Effect.sync(() => failed?.(Cause.squash(cause)))),
            ),
          ),
        ),
      );
      // A job that awaited something is still running: its row will land
      // after whatever is published next, and nothing else would say so.
      if (fiber.pollUnsafe() === undefined)
        writeLogLine(
          CHANNEL,
          'A detached session publication did not finish in its call; its row may land out of order',
        );
    };
    const batches = (
      fromCommit: CommitOrdinal,
      source: 'commits' | 'notices',
    ) =>
      changed(source).pipe(
        Stream.mapAccum(
          () => fromCommit,
          (at) => {
            if (source === 'notices' && noticeHead <= at) return [head, []];
            const through = head;
            if (through <= at) return [at, []];
            const from = Math.max(at, oldest());
            const live = Stream.succeed({
              rows: retained(from, through),
              through,
            });
            return [
              through,
              // Missing rows need no read if every notice is still here.
              from > at &&
              (source === 'commits' || (kept[0]?.noticeBefore ?? 0) > at)
                ? [readThrough(log.readDisplay, at, from), live]
                : [live],
            ];
          },
        ),
        Stream.flatten,
      );
    return {
      transact,
      detach,
      streamText: (runId, event) => {
        const next = withStreamEvent(liveText, runId, event);
        if (next === liveText) return;
        liveText = next;
        changes.invalidateUnsafe([`transcript/${runId}`]);
      },
      liveText: () => liveText,
      local: () => local,
      setLocal: (part) => {
        local = { ...local, ...part };
        changes.invalidateUnsafe(['local']);
      },
      changed,
      removeRun,
      close,
      closed: () => closed,
      head: () => head,
      listingHead: () => listingHead,
      recentRows: (after, through) => {
        if (after === through) return [];
        if (after < oldest() || through > head || after > through)
          return undefined;
        return retained(after, through);
      },
      noticeHead: () => noticeHead,
      notices: (fromCommit) =>
        batches(fromCommit, 'notices').pipe(
          Stream.map(({ rows, through }) => {
            const notices: SessionNotice[] = [];
            for (const row of rows) {
              const notice = noticeOf(row);
              if (notice) notices.push(notice);
            }
            return { rows: notices, through };
          }),
        ),
      all: (fromCommit, drained) =>
        batches(fromCommit, 'commits').pipe(
          Stream.flatMap(({ rows, through }) => {
            const display = Stream.fromIterable(rows);
            return drained === undefined
              ? display
              : display.pipe(
                  Stream.onEnd(SubscriptionRef.set(drained, through)),
                );
          }),
        ),
    };
  }),
);

/** Read through `upTo` one page at a time. The final batch marks that
 *  commit even if the store has already collected rows in the range. */
const readThrough = (
  read: (
    fromCommit: CommitOrdinal,
  ) => Stream.Stream<DisplayRow, DatabaseReadFailed>,
  fromCommit: CommitOrdinal,
  upTo: CommitOrdinal,
) =>
  Stream.concat(
    read(fromCommit).pipe(
      Stream.takeWhile((event) => event.commit <= upTo),
      Stream.mapArray((rows) => [
        { rows, through: Arr.lastNonEmpty(rows).commit },
      ]),
    ),
    Stream.succeed({ rows: [], through: upTo }),
  );
