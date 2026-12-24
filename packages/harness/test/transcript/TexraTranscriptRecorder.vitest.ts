import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';

import { MESSAGE_TYPES, type RunId } from '@texra-ai/worldline/schemas';
import { createTestRunTrace } from '@test/support/sessionTestUtils';

describe('createTestRunTrace undecodable compaction payload', () => {
  it.effect(
    'writes an error row naming the diagnostic instead of dropping it',
    () =>
      Effect.gen(function* () {
        // cast: a fixture run id; the trace only stamps it on its rows.
        const { trace, rows } = createTestRunTrace('stream:test' as RunId);

        // A stored row a typed log call cannot write: an earlier or foreign
        // producer's.
        yield* trace.emit({
          type: 'log',
          level: 'info',
          message: 'Compacting context',
          messageType: MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY,
          data: { state: 'started' },
        });

        expect(rows()).toMatchObject([
          {
            kind: 'error',
            summary: { full: 'Malformed contextCompactionActivity payload' },
            details: [
              { key: 'message', value: expect.stringContaining('operationId') },
            ],
          },
        ]);
      }),
  );
});

describe('createTestRunTrace script stage across a stop and resume', () => {
  it.effect("reopens the stage when a resumed call's card starts again", () =>
    Effect.gen(function* () {
      // cast: a fixture run id; the trace only stamps it on its rows.
      const { trace, lifecycle, transcript } = createTestRunTrace(
        'stream:test' as RunId,
      );
      const call = {
        type: 'tool.start',
        logId: 'call-1',
        stageId: 'script-card',
        toolName: 'subagent',
        input: {},
      } as const;
      yield* trace.emit({
        type: 'tool.start',
        logId: 'script-card',
        toolName: 'script',
        input: { code: '', title: 'Map' },
      });
      yield* trace.emit(call);
      lifecycle({
        type: 'run.end',
        outcome: 'cancelled',
      });
      lifecycle({ type: 'run.activate' });
      // The resumed call keeps its card: it starts the same `logId` again.
      yield* trace.emit(call);

      expect(transcript().stages).toMatchObject([
        { id: 'script-card', name: 'Map', end: null },
      ]);
      // The card the run's end cut is running again, as its stage is.
      const card = transcript().rows.find((row) => row.id === 'call-1');
      expect(card).toMatchObject({
        model: { status: 'in_progress' },
      });
      expect(card).not.toHaveProperty('cutByRunEnd');
    }),
  );
});
