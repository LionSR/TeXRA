import {
  Effect,
  Equal,
  Fiber,
  Iterable,
  Stream,
  SubscriptionRef,
} from 'effect';

import {
  isChildRun,
  type RunView,
  runIdentityName,
  type RunId,
  type SessionView,
  type SessionListing,
  heldRuns,
  isLive,
  changedRunIds,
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
 * One live child on the `run.children` record, from the session view's own row. The
 * status is where the view says its loop stands (`ready` before the child's
 * `run.activate` is applied), not a launcher's optimistic reading of it.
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
 * Headless CLI progress output. Every display row the session commits goes
 * out as one `kind: "progress"` record whose `event` is the row's `type` and
 * whose `payload` is the rest of the row, field names untouched: the CLI
 * contract is a versioned projection of `DisplayRow`, not a second
 * vocabulary (`CLI_NDJSON_CONTRACT`, stamped by the NDJSON sink).
 *
 * It reads `view.events(view.head())` directly: every event
 * above the store's head in commit order, never the view, so a
 * `log` no surface subscribed to still becomes its line and two
 * same-type updates never collapse.
 *
 * The one record that is not an event is `run.children`, a parent's live
 * child list. Only locally held children contribute. A change to this
 * list follows the row it describes. A view that
 * has advanced past the tail's last written row waits for the tail, so a
 * child list never precedes a row it already reports. Like the tail, it is scoped
 * to the attach boundary: the child lists the session view holds at attach seed the
 * comparison without being written, so a resumed session does not replay
 * its earlier parents.
 *
 * Detaching drains: the tail runs to the head captured at detach, so the
 * last line published before the run finished is on the wire before the
 * caller writes its result record, and the child list is derived once more
 * from the drained view. The drain waits on the tail's own coordinate
 * (`view.events`'s `drained`), not on the events: a transcript row the
 * store no longer holds emits nothing, and the ordinal captured at detach may
 * be exactly that row's.
 *
 * The tail and child-list listeners start before attach returns so the first
 * subsequent commit is read. Their scope drains the projection before
 * interrupting the listeners.
 */
export const attachCliSessionProgressProjection = Effect.fn(
  'attachCliSessionProgressProjection',
)(function* (session: Pick<LocalSession, 'view'>) {
  /** The tail's coordinate: the commit each forward read covered, set once
   *  that read's events have all been written below, so it never runs ahead
   *  of an event this fiber has yet to write. */
  const drainedTo = yield* SubscriptionRef.make(session.view.head());
  /** The ordinal the projection attached at: the tail's own boundary. */
  const attachedAt = SubscriptionRef.getUnsafe(drainedTo);
  /** The ordinal detach cut at; nothing above it is written. */
  let stopAt = Infinity;
  // Keep only parents with live children. The last departure produces
  // one empty list. A child created before it is held produces none.
  const written = new Map<RunId, ReturnType<typeof childRow>[]>();
  let compared: SessionListing | undefined;
  const emitChildren = (
    { listing: view, cursor }: SessionView,
    to: number,
  ): void => {
    if (cursor > to || view === compared) return;
    const previous = compared;
    compared = view;
    const changes = changedRunIds(previous, view);
    if (
      previous &&
      changes &&
      previous.local === view.local &&
      !Iterable.some(changes, (id) => {
        if (!view.local.has(id)) return false;
        const child = runViewOf(view, id);
        const before = runViewOf(previous, id);
        return (
          isChildRun(child) &&
          (child.position !== before?.position ||
            child.identity !== before.identity ||
            child.holder !== before.holder)
        );
      })
    )
      return;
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
  // Seed from the session view as it stands at attach, before any fiber can see a
  // later level: the store's head bounds the session view, so this writes nothing.
  emitChildren(session.view.current(), attachedAt);

  const fork = Effect.forkScoped({ startImmediately: true });
  // A store read that fails ends the tail: no further line can be written
  // in order, so the records stop there and stderr says why.
  const tail = yield* fork(
    Stream.runForEach(session.view.events(attachedAt, drainedTo), (event) =>
      Effect.sync(() => {
        if (event.commit > stopAt) return;
        writeProgressRow(event);
      }),
    ).pipe(
      Effect.tapError((failure) =>
        Effect.logWarning(
          `Progress records stopped: the session's rows could not be read: ${failure.message}`,
        ).pipe(Effect.annotateLogs({ data: failure })),
      ),
    ),
  );
  // The child list's source: every view level, against the tail's
  // coordinate, so a level ahead of the tail waits for its lines.
  yield* fork(
    Stream.runForEach(
      Stream.zipLatest(
        session.view.changes.pipe(
          Stream.changesWith((a, b) => a.listing === b.listing),
        ),
        SubscriptionRef.changes(drainedTo),
      ),
      ([view, to]) => Effect.sync(() => emitChildren(view, to)),
    ),
  );

  // The detach: cut at the store's head, wait for the tail's coordinate to
  // reach it (at once when it already has), derive the child list once more
  // from the drained view, and stop. A cut that names a pruned row, or a tail
  // already past the head, is reached through the coordinate, not an event.
  // A tail that ended (its read failed) reaches no coordinate, and the lines
  // it did not write get no child list after them.
  const detach = Effect.gen(function* () {
    stopAt = session.view.head();
    yield* Effect.raceFirst(
      SubscriptionRef.changes(drainedTo).pipe(
        Stream.filter((to) => to >= stopAt),
        Stream.runHead,
      ),
      Fiber.await(tail),
    );
    // `stopAt` is the store's head, which no view level can be past, so the
    // child list gate is open here and the last one goes out with the drain.
    if ((yield* SubscriptionRef.get(drainedTo)) >= stopAt)
      emitChildren(session.view.current(), stopAt);
  });
  yield* Effect.addFinalizer(() => detach);
});
