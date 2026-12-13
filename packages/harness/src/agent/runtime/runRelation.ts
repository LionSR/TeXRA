/**
 * A run's line of launchers as the store records it, for code that must
 * not trail the log (a job that writes, a stop's cascade): its ids
 * ({@link ancestorIds}) or its rows ({@link ancestryRows}). The session
 * view states the same lines on each run (`parentId`, `ancestors`,
 * `childIds`), and every reader that only shows them reads the view.
 */
import { Effect } from 'effect';

import type { RunId } from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { RunRows } from '@shared/session/runRowsShape';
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

/**
 * The rows of each run from the `starts` up to their roots, by run: what a
 * job reads parentage or grants from. A parent that is not there ends its
 * line.
 */
export const ancestryRows = Effect.fnUntraced(function* (
  log: Facts,
  ...starts: readonly (RunId | null)[]
): Effect.fn.Return<ReadonlyMap<RunId, RunRows>, DatabaseReadFailed> {
  const rows = new Map<RunId, RunRows>();
  for (const start of starts) {
    for (let id = start; id !== null && !rows.has(id);) {
      const own = yield* log.facts(id);
      if (own === null) break;
      rows.set(id, own);
      id = own.start?.parent?.id ?? null;
    }
  }
  return rows;
});
