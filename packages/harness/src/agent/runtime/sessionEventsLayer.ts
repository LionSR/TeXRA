/**
 * The session event layer over its root's SQLite database. Each job commits one
 * transaction, then keeps the rows it wrote for the session's readers; a tail
 * reads from the store what is no longer kept. What a reader is handed beside
 * the rows is written in the same turns: the text its runs stream between those
 * rows (`liveText.ts`) and what this process knows of them.
 */
import { Effect, Layer, Option, PubSub, Scheduler, Stream } from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';

import { watchLatest } from '@shared/session/sessionViews';
import { boundsLifecycle } from '@shared/session/runFacts';
import {
  type CommitOrdinal,
  type DisplayRow,
  type LocalSnapshot,
  type RunId,
  type SessionRow,
} from '@shared/schemas';
import type { RowOf } from '@shared/session/runRowsShape';
import { Database, type DatabaseWriteFailed } from '@shared/session/database';
import {
  emptyLiveText,
  type LiveText,
  withStreamEnded,
  withText,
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

/** The budget one session close spends waiting for its runs to end before it
 *  logs the ones still live (`Sessions.close`): a hung run must not wedge
 *  desktop quit, the extension's ~5s deactivate budget or a CLI SIGTERM. */
export const SESSION_CLOSE_DEADLINE_MS = 5_000;

/** The newest jobs' rows stay in memory: a reader wakes within a few commits of
 *  each, and one further behind reads the store. */
const KEPT_COMMITS = 64;

/** A job that opened another would publish the inner one's rows before its
 *  own transaction committed. */
const reentered = Effect.die(
  new Error(
    'A publisher job opened another publication: append through the job instead',
  ),
);

const wentOn = Effect.die(
  new Error('A publisher job went on after one of its appends failed'),
);

/**
 * The publisher and public event readers over the root's database.
 *
 * A publication is one SQLite transaction (`Database.job`) and the publication
 * of its rows, run where it is called as one uninterrupted turn: the driver is
 * synchronous, a job awaits nothing, and the scheduler does not take the fiber
 * off in between. So commit order and the order subscribers see are the order
 * of the calls. A job that fails rolls back whole and publishes nothing.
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
    let local: LocalSnapshot = {
      runsHere: [],
      requests: [],
      historyId: log.historyId,
      revision: log.revision,
    };
    // A deletion can be collected while a display reader is blocked.
    // Share only the markers until each active reader has taken them.
    const removals = yield* PubSub.unbounded<RowOf<'run.removed'>>();
    // Ordinary changes need only one signal per reader.
    const changes = yield* Reactivity.make;
    const changed: SessionEventsShape['changed'] = (interest) => {
      const keys =
        typeof interest === 'string'
          ? [interest]
          : 'transcripts' in interest
            ? [
                interest.follow,
                'local',
                ...Array.from(interest.transcripts, (id) => `transcript/${id}`),
              ]
            : [`${interest.kind}/${interest.runId}`];
      return watchLatest(changes, [...keys, 'close'], () => head).pipe(
        Stream.takeUntil(() => closed),
      );
    };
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
            PubSub.publishUnsafe(removals, row);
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
        let failed = false;
        const append: Append = (events) =>
          log.appendAll(events).pipe(
            Effect.tap((rows) => Effect.sync(() => appended.push(...rows))),
            Effect.tapCause(() => Effect.sync(() => (failed = true))),
          );
        return log
          .job(
            Effect.suspend(() => {
              // A transaction run again starts from no rows.
              appended.length = 0;
              failed = false;
              // The failed append's rows must not commit with the job's.
              return Effect.tap(job(append, appended), () =>
                failed ? wentOn : Effect.void,
              );
            }),
          )
          .pipe(
            Effect.tap(() => publish(appended)),
            Effect.uninterruptible,
            Effect.provideService(Scheduler.PreventSchedulerYield, true),
          );
      });
    /** `work`, unless the session events have closed or a job is asking:
     *  decided in the turn that runs it, so a close cannot land between. */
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
    const close = Effect.sync(() => {
      if (closed) return;
      closed = true;
      changes.invalidateUnsafe(['close']);
    });
    yield* Effect.addFinalizer(() => close);
    const transact: SessionEventsShape['transact'] = (job) =>
      awaited(
        commit((append, appended) =>
          Effect.map(job(append), (value) => ({
            value,
            through: appended.at(-1)?.commit ?? null,
          })),
        ),
      );
    // A change and its signal are one step, so no interrupt separates them.
    const showText = (runId: RunId, change: (held: LiveText) => LiveText) =>
      Effect.sync(() => {
        const next = change(liveText);
        if (next === liveText) return;
        liveText = next;
        changes.invalidateUnsafe([`transcript/${runId}`]);
      });
    const batches = (
      fromCommit: CommitOrdinal,
      source: PubSub.Subscription<RowOf<'run.removed'>> | 'notices',
    ) =>
      changed(source === 'notices' ? 'notices' : 'commits').pipe(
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
            const deliver = (deleted: readonly RowOf<'run.removed'>[]) => {
              // Missing rows need no read if every notice is still here.
              if (
                from === at ||
                (source === 'notices' && (kept[0]?.noticeBefore ?? 0) <= at)
              )
                return live;
              const earlier = log.readDisplay(at, from, deleted);
              return from === through ? earlier : Stream.concat(earlier, live);
            };
            if (source !== 'notices') {
              // Capture the count with the head. Markers arriving during
              // a page read belong to the next interval.
              const count = Option.getOrThrow(PubSub.remainingUnsafe(source));
              if (count) {
                const pending = PubSub.takeUpTo(source, count);
                const read = Stream.unwrap(Effect.map(pending, deliver));
                return [through, [read]];
              }
            }
            return [through, [deliver([])]];
          },
        ),
        Stream.flatten,
      );
    return {
      transact,
      streamText: (runId, text) =>
        showText(runId, (held) => withText(held, runId, text)),
      endStream: (runId, id) =>
        showText(runId, (held) => withStreamEnded(held, runId, id)),
      liveText: () => liveText,
      local: () => local,
      setLocal: (part) =>
        Effect.sync(() => {
          local = { ...local, ...part() };
          changes.invalidateUnsafe(['local']);
        }),
      changed,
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
      eventBatches: (fromCommit) =>
        Stream.unwrap(
          Effect.map(PubSub.subscribe(removals), (reader) =>
            batches(fromCommit, reader),
          ),
        ),
    };
  }),
);
