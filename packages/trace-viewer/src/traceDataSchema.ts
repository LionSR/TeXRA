/**
 * Runtime validation for trace data loaded from `trace.json` or
 * a standalone page's JSON data block. `TraceDocumentSchema` owns the format: a document
 * written by an older export fails the parse loudly below rather than being
 * normalized (a field this build does not declare included). A plugin fact is
 * kept as written, marked `unavailable` (`readTraceFacts`): the viewer loads no
 * plugin.
 */
import { Result, Schema } from 'effect';

import {
  readTraceFacts,
  TraceDocumentSchema,
  type TraceDocument,
} from '@texra-ai/worldline/schemas';

const INCOMPATIBLE =
  'Trace data does not match the expected schema — this trace file may ' +
  'have been exported by an incompatible TeXRA version:\n';

/** Parse an exported trace before replaying it through the trusted UI path. */
export function parseTraceData(raw: unknown): TraceDocument {
  // A field this build does not declare is a field an earlier build wrote:
  // refused, not stripped, so the row never reads as this build's.
  const result = Schema.decodeUnknownResult(TraceDocumentSchema)(raw, {
    onExcessProperty: 'error',
  });
  if (!Result.isSuccess(result))
    throw new Error(INCOMPATIBLE + result.failure.message);
  return readTraceFacts(result.success);
}
