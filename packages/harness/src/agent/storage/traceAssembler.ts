/**
 * Assemble a static trace: the run aggregate's own display events, in commit
 * order, plus the run's persisted record for the caller's filename.
 *
 * The creation row loses its parent and its follow-up support, because an
 * exported file has no siblings and no writable host (a visible composer
 * would be a dead control against a read-only bridge).
 */
import { Effect } from 'effect';
import { readRunRecord } from '@agent/storage/runOwnership';

import type { RunId, AssembleTraceResult } from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog } from '@shared/session/runHistory';

export const assembleTrace = Effect.fn('assembleTrace')(function* (
  runId: RunId,
): Effect.fn.Return<AssembleTraceResult, DatabaseReadFailed, SessionLog> {
  const log = yield* SessionLog;
  const record = yield* readRunRecord(yield* log.facts(runId));
  if (!record) return { status: 'no_record' };
  const events = yield* log.display(runId);
  // The display read already excludes private rows and adds the response
  // text that the store keeps inside each model message.
  if (events.length === 0) return { status: 'no_rows' };
  return {
    status: 'ok',
    record,
    trace: {
      runId,
      events: events.map((event) => {
        if (event.type === 'run.start')
          return { ...event, parent: null, takesFollowUps: false };
        return event;
      }),
    },
  };
});
