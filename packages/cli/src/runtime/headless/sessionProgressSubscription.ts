import { Effect, Equal, Fiber, Stream } from 'effect';

import {
  isChildRun,
  type RunView,
  runIdentityName,
  type RunId,
  type SessionView,
  type SessionListing,
  heldRuns,
  isLive,
  runViewOf,
} from '@texra-ai/worldline/schemas';
import { compareByNewestCreationTime } from '@texra-ai/worldline/transcript';
import { writeNdjsonStdout } from '../platform/logSinks';
import type { LocalSession } from '@texra-ai/worldline';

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
    const running = child.position === 'running';
    if (
      !first ||
      (running !== (first.position === 'running')
        ? running
        : compareByNewestCreationTime(child, first) < 0)
    )
      first = child;
  }
  return { count, first };
}

/**
 * One held child on the `run.children` record, from the session view's own
 * row, idle between turns included. The status is where the view says its
 * loop stands (`ready` before the child's `run.activate` is applied, `waiting`
 * between turns), not a launcher's optimistic reading of it.
 */
function childRow(child: RunView) {
  return {
    childRunId: child.id,
    agentName: runIdentityName(child.identity),
    identity: child.identity,
    status: child.position,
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

/**
 * Write every committed display row in order, even for runs with no
 * transcript subscribers. Each `run.children` record describes the latest
 * held children of a parent and follows the rows it depends on.
 *
 * The enclosing scope drains all writes through the head at detach before
 * the caller writes its result. A read with no surviving rows still counts.
 */
export const attachCliSessionProgressProjection = Effect.fn(
  'attachCliSessionProgressProjection',
)(function* (session: Pick<LocalSession, 'view'>) {
  const attachedAt = session.view.head();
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
    session.view.eventBatches(attachedAt).pipe(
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
      stopAt = session.view.head();
      // A failed reader has already reported its error. Its fiber ends
      // without advancing through the missing rows.
      if (through < stopAt) yield* Fiber.await(tail);
      if (through >= stopAt) emitChildren(yield* session.view.applied(stopAt));
    }),
  );
});
