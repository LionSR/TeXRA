/**
 * An exported trace is already in this page. Validate it once, then answer
 * the shell's session procedures directly from the immutable document.
 * A standalone export supplies the data inline, since a page opened from
 * file:// cannot fetch a sibling trace.json.
 */
import { Effect, Schema, Stream } from 'effect';
import { FetchHttpClient, HttpClient } from 'effect/http';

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
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  static from = (cause: unknown) =>
    new TraceLoadFailed({ message: ensureError(cause).message, cause });
}

const loadTrace = Effect.fn('traceViewer.loadTrace')(function* () {
  const embedded = document.getElementById(TRACE_DATA_ID);
  let raw: unknown;
  if (embedded) {
    embedded.remove();
    raw = yield* Effect.try({
      try: () => JSON.parse(embedded.textContent),
      catch: TraceLoadFailed.from,
    });
  } else {
    const params = new URLSearchParams(window.location.search);
    const file = params.get('trace') ?? 'trace.json';
    const url = yield* Effect.try({
      try: () => new URL(file, document.baseURI),
      catch: TraceLoadFailed.from,
    });
    const response = yield* HttpClient.get(url).pipe(
      Effect.mapError(TraceLoadFailed.from),
    );
    if (response.status < 200 || response.status >= 300)
      return yield* new TraceLoadFailed({
        message: `Failed to fetch ${file}: ${response.status}`,
      });
    raw = yield* response.json.pipe(Effect.mapError(TraceLoadFailed.from));
  }
  return yield* Effect.try({
    try: () => parseTraceData(raw),
    catch: TraceLoadFailed.from,
  });
});

/** The page loads exactly one trace. */
export const trace = loadTrace().pipe(Effect.provide(FetchHttpClient.layer));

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
