/**
 * An exported trace is already in this page: one opened from file:// could
 * not fetch it. Validate it once, then answer the shell's session procedures
 * directly from the immutable document.
 */
import { Effect, Schema, Stream } from 'effect';

import {
  ensureError,
  Rejected,
  type TraceDocument,
} from '@texra-ai/worldline/schemas';
import { TRACE_DATA_ID } from '@texra/shared/tracePage';
import { emptyHostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { LocalSessionClient } from '@texra/shared/session/sessionFrames';

import { parseTraceData } from './traceDataSchema';
import { traceFrame } from './traceFrames';

class TraceLoadFailed extends Schema.TaggedError<TraceLoadFailed>()(
  'TraceLoadFailed',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** The page loads exactly one trace. */
export const trace = Effect.try({
  try: () => {
    const embedded = document.getElementById(TRACE_DATA_ID);
    if (!embedded) throw new Error('This page holds no exported trace.');
    embedded.remove();
    return parseTraceData(JSON.parse(embedded.textContent));
  },
  catch: (cause) =>
    new TraceLoadFailed({ message: ensureError(cause).message, cause }),
});

/** Open the run at the selected commit. A trace accepts no writes. */
export function traceClient(
  document: TraceDocument,
  cut: number | null,
): LocalSessionClient {
  const refused = Effect.fail(
    new Rejected({ reason: 'An exported trace is read-only.' }),
  );
  return {
    'session.frames': (subscribe) =>
      Stream.succeed(traceFrame(document, subscribe, cut)),
    // The shell renders nothing until a host snapshot arrives. A trace launches
    // nothing, so its one snapshot holds no catalogs.
    'session.host': () => Stream.succeed(emptyHostSnapshot({ name: 'Trace' })),
    'session.actions': () =>
      Stream.succeed({ kind: 'select', runId: document.runId }),
    'session.request': () => refused,
    'host.request': () => refused,
  };
}
