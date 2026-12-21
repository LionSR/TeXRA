import { describe, expect, it } from 'vitest';

import { Schema } from 'effect';
import {
  runViewOf,
  RunIdSchema,
  type TraceDocument,
} from '@texra-ai/worldline/schemas';
import { DisplayRowSchema } from '@shared/schemas';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { runStart } from '@test/support/sessionRows';
import { traceFrame } from '../../../packages/trace-viewer/src/traceFrames';
// Relative import: `packages/trace-viewer` is a separate workspace package
// with no path alias into the root vitest config, but this suite exercises
// the real replay pipeline (`@ui/progress`'s dispatcher + slices),
// so a plain relative import is the simplest way to reach it.

const RUN_ID = Schema.decodeSync(RunIdSchema)('abc123');
const AGGREGATE = RUN_ID;

/** The view the trace's rows build, with the run's transcript
 *  subscribed. */
function foldTrace(trace: TraceDocument) {
  const frame = traceFrame(trace, {
    cursor: 0,
    aggregates: [{ id: AGGREGATE, fromSeq: 0 }],
  });
  // The frame is the reader's one batch, applied as the view takes it.
  const { view } = makeSessionViewUpdater().apply(frame);
  return runViewOf(view.listing, trace.runId);
}

/** The document as `assembleTrace` writes it: the run aggregate's display
 *  rows, seq and commit dense from 1, no owner. */
function traceDocument(
  ...bodies: readonly Record<string, unknown>[]
): TraceDocument {
  return {
    runId: RUN_ID,
    events: bodies.map((body, index) =>
      Schema.decodeUnknownSync(DisplayRowSchema)({
        aggregateId: AGGREGATE,
        seq: index + 1,
        commit: index + 1,
        at: 1_767_225_600_000 + index,
        ...body,
      }),
    ),
  };
}

describe('traceFrame replays the document through the one view update', () => {
  it('reports no durable outcome when the document carries no run.end', () => {
    // No terminal fact: an exported trace with no producer reads as an
    // interrupted run, never as a finished one.
    const start = { ...runStart(AGGREGATE), uid: crypto.randomUUID() };
    expect(foldTrace(traceDocument(start))?.standing.kind).not.toBe('ended');
  });
});
