import { Deferred, Effect, Equal, Fiber, Schedule, Stream } from 'effect';

import {
  isChildRun,
  type DisplayRow,
  type RunView,
  type RunId,
  type SessionListing,
  heldRuns,
  isLive,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import {
  compareByNewestCreationTime,
  sessionViews,
  type SessionViewInput,
} from '@texra-ai/worldline/transcript';
import { writeNdjsonStdout } from '../platform/logSinks';
import type { Session } from '@texra-ai/worldline';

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

/** How long the last read at detach waits for a service that went away. */
const LAST_READ_WITHIN = '5 seconds';

/**
 * Write every committed display row of run `root` and its descendants, in
 * commit order. Each `run.children` record describes the latest held
 * children of a parent and follows the rows it depends on.
 *
 * The enclosing scope reads once more at detach, so every row committed by
 * then is out before the caller writes its result.
 */
export const attachCliSessionProgressProjection = Effect.fn(
  'attachCliSessionProgressProjection',
)(function* (session: Pick<Session, 'view'>, root: RunId) {
  // The tree's runs, each with the sequence its next read starts at.
  const next = new Map<RunId, number>([[root, 0]]);
  let cursor = 0;
  let revision: string | undefined;
  // A read that finds a new child ends. The next one holds the child's rows
  // from its first, and the rows read so far wait for it, so the rows of a
  // tree are written in commit order.
  let found: ReadonlySet<RunId> = new Set();
  // Two reads can carry the same row. One commit can show as several: a
  // response's usage, and a card for each call it issues.
  const rows = new Map<string, DisplayRow>();
  // Keep only parents with held children. The last departure produces
  // one empty list. A child created before it is held produces none.
  const written = new Map<RunId, ReturnType<typeof childRow>[]>();
  const findChildren = (batch: readonly SessionViewInput[]): boolean => {
    const children = new Set<RunId>();
    for (const input of batch) {
      if (input._tag !== 'event' || input.event.type !== 'run.start') continue;
      const { aggregateId, parent } = input.event;
      if (!parent || !next.has(parent.id) || next.has(aggregateId)) continue;
      next.set(aggregateId, 0);
      children.add(aggregateId);
    }
    found = children;
    return found.size > 0;
  };
  const write = ({
    view: { listing, cursor: through },
    inputs,
  }: Stream.Success<ReturnType<typeof sessionViews>>): void => {
    cursor = through;
    const due = new Map(next);
    for (const input of inputs) {
      if (input._tag === 'local') revision = input.revision;
      if (input._tag !== 'event') continue;
      const { event } = input;
      const { aggregateId, seq } = event;
      if (seq < (due.get(aggregateId) ?? Infinity)) continue;
      const card = 'logId' in event ? event.logId : '';
      rows.set(`${event.commit} ${event.type} ${card}`, event);
      if (!found.has(aggregateId))
        next.set(aggregateId, Math.max(next.get(aggregateId) ?? 0, seq + 1));
    }
    if (found.size > 0) return;
    for (const row of [...rows.values()].sort((a, b) => a.commit - b.commit))
      writeProgressRow(row);
    rows.clear();
    const groups = Map.groupBy(
      heldChildren(listing),
      (child) => child.parentId,
    );
    for (const id of written.keys()) if (!groups.has(id)) groups.set(id, []);
    for (const [runId, runs] of groups) {
      if (!next.has(runId)) continue;
      const children = runs.sort(compareByNewestCreationTime).map(childRow);
      if (Equal.equals(written.get(runId), children)) continue;
      if (children.length) written.set(runId, children);
      else written.delete(runId);
      writeProgressRecord('run.children', { runId, children });
    }
  };
  const read = Stream.suspend(() =>
    session.view.watch({
      cursor,
      revision,
      aggregates: Array.from(next, ([id, fromSeq]) => ({ id, fromSeq })),
    }),
  );
  const whileFound = Stream.repeat(
    Schedule.while(Schedule.forever, () => found.size > 0),
  );
  const detached = yield* Deferred.make<void>();
  const tail = yield* Effect.forkScoped(
    read.pipe(
      Stream.takeUntil(findChildren),
      whileFound,
      Stream.interruptWhen(Deferred.await(detached)),
      // The first batch of a new read holds everything committed by then.
      Stream.concat(
        read.pipe(
          Stream.takeUntil((batch) => {
            findChildren(batch);
            return true;
          }),
          whileFound,
        ),
      ),
      sessionViews,
      Stream.runForEach((batch) => Effect.sync(() => write(batch))),
      Effect.catchCause((cause) =>
        Effect.logWarning(
          `Progress records stopped: the task's rows could not be read: ${toErrorMessage(cause)}`,
        ),
      ),
    ),
    { startImmediately: true },
  );
  yield* Effect.addFinalizer(() =>
    Deferred.succeed(detached, undefined).pipe(
      Effect.andThen(Fiber.join(tail)),
      Effect.timeoutOrElse({
        duration: LAST_READ_WITHIN,
        orElse: () =>
          Effect.logWarning(
            `The task's last progress records were not read within ${LAST_READ_WITHIN}.`,
          ),
      }),
    ),
  );
});
