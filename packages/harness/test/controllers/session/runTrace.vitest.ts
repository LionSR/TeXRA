/**
 * A priced title and its usage share a sequence, as do the tool calls
 * of one response. Taking the first row or the first of each kind loses
 * events. Reading the same batch again must not duplicate them.
 */
// Third-party imports
import { it } from '@effect/vitest';
import { Effect, Stream } from 'effect';
import { expect } from 'vitest';

// Local imports - harness
import { replayTrace } from '@controllers/session/runTrace';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { runStart } from '@test/support/sessionRows';
import {
  emptyRunEndOutput,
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
    const event = (
      read: 'aggregate' | 'all',
      row: DisplayRow,
    ): SessionViewInput => ({ _tag: 'event', read, event: row });
    const usage = { inputTokens: 12, outputTokens: 3, cost: 0.001 };
    const calls = ['first', 'second'].map((logId) => ({
      type: 'tool.start' as const,
      logId,
      toolName: 'bash',
      input: { command: 'ls' },
    }));
    const history: readonly SessionViewInput[] = [
      event('aggregate', { ...envelope(1), type: 'run.activate' }),
      {
        _tag: 'replay.complete',
        existence: { checkedAggregateIds: [], present: [] },
      },
    ];
    // One committed batch as the store's display rows order it: the title,
    // then the `usage` row projected from it at the title's `seq`.
    const live: readonly SessionViewInput[] = [
      event('all', {
        ...envelope(2),
        type: 'run.description',
        description: 'A title',
        by: 'model',
        usage,
      }),
      event('all', { ...envelope(2), type: 'usage', usage }),
      ...calls.map((call) => event('all', { ...envelope(3), ...call })),
    ];
    const end = [
      event('all', {
        ...envelope(4),
        type: 'run.end',
        outcome: 'completed',
        output: emptyRunEndOutput(),
      }),
    ];
    const events = yield* Stream.runCollect(
      replayTrace(
        {
          inputs: Stream.make(history, live, live, end),
          log: { drained: Effect.void, now: () => 4 },
        },
        runId,
        1,
        Effect.void,
      ),
    );
    expect(Array.from(events)).toStrictEqual([
      { type: 'usage', usage },
      ...calls,
    ]);
    const updater = makeSessionViewUpdater();
    updater.apply([
      { _tag: 'subscriptions', set: [{ id: runId, fromSeq: 0 }] },
      event('all', {
        ...runStart(runId),
        ...envelope(1),
        parent: null,
        provenance: null,
      }),
    ]);
    updater.apply(live);
    const view = updater.apply(live);
    expect(view.runs.get(runId)?.transcript.rows.map((row) => row.id)).toEqual([
      'first',
      'second',
    ]);
  }),
);
