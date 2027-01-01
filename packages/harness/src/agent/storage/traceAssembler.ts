/**
 * Assemble a static trace: the run's own display events, in commit order, plus
 * its record for the caller's filename. The creation row loses its parent and
 * its follow-up support: an exported file has no siblings and no writable host.
 */
import { Effect } from 'effect';
import { readRunRecord } from '@agent/storage/runOwnership';

import type { AssembleTraceResult } from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog } from '@shared/session/runHistory';
import type { RunRows } from '@shared/session/runRowsShape';

export const assembleTrace = Effect.fn('assembleTrace')(function* (
  facts: RunRows | null,
): Effect.fn.Return<AssembleTraceResult, DatabaseReadFailed, SessionLog> {
  if (!facts?.start) return { status: 'no_record' };
  const record = yield* readRunRecord(facts);
  if (!record) return { status: 'no_record' };
  const runId = facts.start.aggregateId;
  const events = yield* (yield* SessionLog).display(runId);
  if (events.length === 0) return { status: 'no_rows' };
  return {
    status: 'ok',
    record,
    trace: {
      runId,
      events: events.map((event) =>
        event.type === 'run.start'
          ? { ...event, parent: null, takesFollowUps: false }
          : event,
      ),
    },
  };
});
