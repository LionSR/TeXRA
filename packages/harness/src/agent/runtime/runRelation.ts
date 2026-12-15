/**
 * A run's line of launchers as the store records it, for code that must
 * not trail the log (a job that writes, a stop's cascade). The session
 * view states the same lines on each run (`parentId`, `ancestors`,
 * `childIds`), and every reader that only shows them reads the view.
 */
import { Effect } from 'effect';

import type { RunId } from '@shared/schemas';
import type { SessionLogShape } from '@shared/session/sessionLog';

type Facts = Pick<SessionLogShape, 'facts'>;

/** A run's parent as the store holds it at this call, null for a root or a
 *  run that is not there. A store that cannot be read is a defect: nothing
 *  that reads a line of launchers can be decided without it. */
export const storedParent = (log: Facts, runId: RunId) =>
  log.facts(runId).pipe(
    Effect.orDie,
    Effect.map((facts) => facts?.start?.parent?.id ?? null),
  );

/**
 * The runs above `runId`, nearest first, by their stored parent edges.
 * A run an edge names is on the line whatever else is known of it (one
 * since removed still is). Parentage is a tree; a run already on the line
 * only ends a corrupt cycle.
 */
export const ancestorIds = Effect.fnUntraced(function* (
  log: Facts,
  runId: RunId,
): Effect.fn.Return<RunId[]> {
  const line = new Set<RunId>();
  for (
    let id = yield* storedParent(log, runId);
    id !== null && !line.has(id);
    id = yield* storedParent(log, id)
  )
    line.add(id);
  return [...line];
});
