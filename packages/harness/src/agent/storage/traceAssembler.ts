/**
 * Assemble a static trace: the run aggregate's own display events, in commit
 * order, plus the run's persisted record for the caller's filename.
 *
 * The creation row loses its parent and its follow-up support, because an
 * exported file has no siblings and no writable host (a visible composer
 * would be a dead control against a read-only bridge).
 */
import { Effect } from 'effect';
import { getRunRecords } from '@agent/storage/runOwnership';

import {
  isDisplayRow,
  type RunId,
  type AssembleTraceResult,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog } from '@shared/session/runHistory';

export const assembleTrace = Effect.fn('assembleTrace')(function* (
  runId: RunId,
): Effect.fn.Return<AssembleTraceResult, DatabaseReadFailed, SessionLog> {
  const log = yield* SessionLog;
  const [record, events] = yield* Effect.all(
    [getRunRecords(runId).readRunRecord(), log.display(runId)],
    { concurrency: 2 },
  );
  if (!record) return { status: 'no_record' };
  // The display rows are what the document carries, so the emptiness guard
  // belongs after the filter: a deleted aggregate and one holding only
  // run-history-private rows are both "no replayable timeline", and readers may
  // then treat a non-empty document as having a creation row.
  const displayEvents = events.filter(isDisplayRow);
  if (displayEvents.length === 0) return { status: 'no_rows' };
  return {
    status: 'ok',
    record,
    trace: {
      runId,
      events: displayEvents.map((event) => {
        if (event.type === 'run.start')
          return { ...event, parent: null, takesFollowUps: false };
        return event;
      }),
    },
  };
});
