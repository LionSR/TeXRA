/**
 * Runtime validation for trace data loaded from `trace.json` or
 * a standalone page's JSON data block. `TraceDocumentSchema` owns the format: a document
 * written by an older export fails the parse loudly below rather than being
 * normalized (a field this build does not declare included), and so does a plugin fact this build cannot read, by the
 * store's own rules (`readTraceFacts`): a version outside its fact kind's, a
 * value its fact kind's schema refuses, or a kind its plugin retired. A fact whose plugin this build lacks is
 * kept as written, marked `unavailable`, as the store reads it.
 */
import { Result, Schema } from 'effect';

import {
  readTraceFacts,
  toErrorMessage,
  TraceDocumentSchema,
  type TraceDocument,
} from '@texra-ai/worldline/schemas';
import { THEORY_RETIRED_FACT_KINDS } from '@texra/tools/theory/programs';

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
  try {
    return readTraceFacts(result.success, THEORY_RETIRED_FACT_KINDS);
  } catch (error) {
    throw new Error(INCOMPATIBLE + toErrorMessage(error), { cause: error });
  }
}
