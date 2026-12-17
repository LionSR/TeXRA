/**
 * A priced title and its usage share a sequence, as do the tool calls
 * of one response. Taking the first row or the first of each kind loses
 * events. Reading the same batch again must not duplicate them.
 */
// Third-party imports
import { transcriptOf } from '@shared/session/sessionView';
import { it } from '@effect/vitest';
import { Effect, Stream } from 'effect';
import { expect } from 'vitest';

// Local imports - harness
import { replayTrace } from '@controllers/session/runTrace';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { runStart } from '@test/support/sessionRows';
import {
  RunIdSchema,
  type DisplayRow,
  type SessionViewInput,
} from '@shared/schemas';

it.effect('reads every event of a shared sequence once', () =>
  Effect.gen(function* () {
    const runId = RunIdSchema.make('aa0001');
    const envelope = (seq: number) => ({
      aggregateId: runId,
      seq,
      commit: seq,
      at: 1_700_000_000_000 + seq,
    });
    const usage = { inputTokens: 12, outputTokens: 3, cost: 0.001 };
    const calls = ['first', 'second'].map((logId) => ({
      type: 'tool.start' as const,
      logId,
      toolName: 'bash',
      input: { command: 'ls' },
    }));
    // One committed batch as the store's display rows order it: the title,
    // then the `usage` row projected from it at the title's `seq`.
    const rows: readonly DisplayRow[] = [
      {
        ...envelope(2),
        type: 'run.description',
        description: 'A title',
        by: 'model',
        usage,
      },
      { ...envelope(2), type: 'usage', usage },
      ...calls.map((call) => ({ ...envelope(3), ...call })),
    ];
    const live = { rows, chunks: [] };
    const end: DisplayRow = {
      ...envelope(4),
      type: 'run.end',
      outcome: 'completed',
    };
    const events = yield* Stream.runCollect(
      replayTrace(Stream.make(live, live, { rows: [end], chunks: [] }), 1),
    );
    expect(Array.from(events)).toStrictEqual([
      { type: 'usage', usage },
      ...calls,
    ]);
    const updater = makeSessionViewUpdater();
    updater.apply([
      { _tag: 'subscriptions', set: [{ id: runId, fromSeq: 0 }] },
      {
        _tag: 'event',
        read: 'all',
        event: {
          ...runStart(runId),
          ...envelope(1),
          uid: crypto.randomUUID(),
          parent: null,
          provenance: null,
        },
      },
    ]);
    const inputs: SessionViewInput[] = rows.map((event) => ({
      _tag: 'event',
      read: 'all',
      event,
    }));
    updater.apply(inputs);
    const { view } = updater.apply(inputs);
    expect(transcriptOf(view, runId)?.rows.map((row) => row.id)).toEqual([
      'first',
      'second',
    ]);
  }),
);
