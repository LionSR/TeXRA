import { Effect, Equal, Fiber, Stream } from 'effect';

import {
  isChildRun,
  type RunView,
  type RunId,
  type SessionView,
  type SessionListing,
  heldRuns,
  isLive,
  runViewOf,
} from '@texra-ai/worldline/schemas';
import { compareByNewestCreationTime } from '@texra-ai/worldline/transcript';
import { writeNdjsonStdout } from '../platform/logSinks';
import type { LocalSession, Session } from '@texra-ai/worldline';
import { SESSION_CLOSE_DEADLINE_MS } from '@texra-ai/worldline/plugins';

function* heldChildren(view: SessionListing) {
  for (const child of heldRuns(view)) if (isChildRun(child)) yield child;
}

/** Report the newest running agent in preference to a waiting one. */
export function activeAgents(view: SessionListing, parent: RunId) {
  let count = 0;
  let first: RunView | undefined;
  for (const child of heldChildren(view)) {
    if (
      child.parentId !== parent ||
      child.identity.kind !== 'agent' ||
      !isLive(child)
    )
      continue;
    count += 1;
    const running = child.standing.kind === 'running';
    if (
      !first ||
      (running !== (first.standing.kind === 'running')
        ? running
        : compareByNewestCreationTime(child, first) < 0)
    )
      first = child;
  }
  return { count, first };
}

/**
 * One held child on the `run.children` record, from the session view's own
 * row, idle between turns included. The status is where the view says it
 * stands (`ready` before the child's `run.activate` is applied, `waiting`
 * between turns), not a launcher's optimistic reading of it.
 */
function childRow(child: RunView) {
  return {
    childRunId: child.id,
    identity: child.identity,
    status: child.standing.kind === 'created' ? 'ready' : child.standing.kind,
  };
}

/** One `kind: "progress"` record on stdout. */
function writeProgressRecord(event: string, payload: unknown): void {
  writeNdjsonStdout({
    kind: 'progress',
    event,
    payload,
  });
}

/**
 * One committed session row as its progress record: `event` is the row's
 * `type`, `payload` the rest of the row.
 */
export function writeProgressRow(row: { readonly type: string }): void {
  const { type, ...payload } = row;
  writeProgressRecord(type, payload);
}

/** `runId`'s own rows after `from` as the TeXRA service sends them, in the
 *  batches {@link LocalSession} reads from its store. */
const serviceRows = (session: Session, runId: RunId, from: number) =>
  session.view
    .watch({ cursor: from, aggregates: [{ id: runId, fromSeq: 0 }] })
    .pipe(
      Stream.map((inputs) => {
        const last = inputs.at(-1);
        return {
          rows: inputs.flatMap((input) =>
            // The listing repeats a run's newest rows.
            input._tag === 'event' &&
            input.read !== 'listing' &&
            input.event.aggregateId === runId &&
            input.event.commit > from
              ? [input.event]
              : [],
          ),
          through: last?._tag === 'drained' ? last.cursor : from,
        };
      }),
    );

/**
 * Write every committed display row in order, even for runs with no
 * transcript subscribers. Each `run.children` record describes the latest
 * held children of a parent and follows the rows it depends on. In a
 * session the service holds, the rows are `runId`'s own alone.
 *
 * The enclosing scope drains all writes through the head at detach before
 * the caller writes its result. A read with no surviving rows still counts.
 */
export const attachCliSessionProgressProjection = Effect.fn(
  'attachCliSessionProgressProjection',
)(function* (session: Session | LocalSession, runId: RunId) {
  const local = 'drained' in session ? session : undefined;
  const head = () => local?.view.head() ?? session.view.current().cursor;
  const attachedAt = head();
  let through = attachedAt;
  let stopAt = Infinity;
  // A slow writer only needs the most recent list that it has yet to report.
  type Activity = Pick<SessionView, 'listing' | 'cursor'>;
  let pending: Activity | undefined;
  // Keep only parents with held children. The last departure produces
  // one empty list. A child created before it is held produces none.
  const written = new Map<RunId, ReturnType<typeof childRow>[]>();
  let compared: SessionListing | undefined;
  const emitChildren = (snapshot: Activity): void => {
    const { listing: view, cursor } = snapshot;
    if (cursor > stopAt) return;
    if (cursor > through) {
      pending = snapshot;
      return;
    }
    pending = undefined;
    if (view === compared) return;
    compared = view;
    const groups = Map.groupBy(heldChildren(view), (child) => child.parentId);
    for (const id of written.keys()) {
      if (!groups.has(id)) groups.set(id, []);
    }
    for (const [runId, runs] of groups) {
      if (runId === null) continue;
      const children = runs.sort(compareByNewestCreationTime).map(childRow);
      if (Equal.equals(written.get(runId), children)) continue;
      if (children.length) written.set(runId, children);
      else written.delete(runId);
      if (cursor > attachedAt && runViewOf(view, runId))
        writeProgressRecord('run.children', { runId, children });
    }
  };
  // Children already present at attach seed the comparison silently.
  emitChildren(session.view.current());

  const fork = Effect.forkScoped({ startImmediately: true });
  const tail = yield* fork(
    (
      local?.view.eventBatches(attachedAt) ??
      serviceRows(session, runId, attachedAt)
    ).pipe(
      Stream.runForEachWhile((batch) =>
        Effect.sync(() => {
          for (const row of batch.rows) {
            if (row.commit > stopAt) break;
            writeProgressRow(row);
          }
          through = batch.through;
          if (pending) emitChildren(pending);
          return through < stopAt;
        }),
      ),
      Effect.tapError((failure) =>
        Effect.logWarning(
          `Progress records stopped: the session's rows could not be read: ${failure.message}`,
        ).pipe(Effect.annotateLogs({ data: failure })),
      ),
    ),
  );
  yield* fork(
    Stream.runForEach(session.view.activity, (snapshot) =>
      Effect.sync(() => {
        if (stopAt === Infinity) emitChildren(snapshot);
      }),
    ),
  );

  yield* Effect.addFinalizer(() =>
    Effect.gen(function* () {
      stopAt = head();
      // A failed reader has already reported its error. Its fiber ends
      // without advancing through the missing rows. A service that went
      // away never sends them.
      if (through < stopAt)
        yield* Effect.timeoutOption(
          Fiber.await(tail),
          SESSION_CLOSE_DEADLINE_MS,
        );
      if (through >= stopAt)
        emitChildren(
          local ? yield* local.view.applied(stopAt) : session.view.current(),
        );
    }),
  );
});
