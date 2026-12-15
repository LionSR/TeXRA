// A replay can exceed the socket's liveness window or NDJSON line limit.
// Sending rows separately once let a reader see the listing's outcome
// before the transcript. Disconnecting must discard the unfinished read.

// Third-party imports
import { it } from '@effect/vitest';
import { Effect, Schema, Stream } from 'effect';
import { expect } from 'vitest';

// Local imports
import { RunIdSchema } from '@texra-ai/worldline/schemas';
import type { SessionViewInput } from '@texra-ai/worldline/transcript';
import {
  frameSubscription,
  readsOf,
} from '@texra/controllers/session/SessionFramer';

it.effect(
  'bounds the messages on the wire and delivers only complete reads',
  () =>
    Effect.gen(function* () {
      const runId = Schema.decodeUnknownSync(RunIdSchema)('abcdef123456');
      const text = 'x'.repeat(1 << 20);
      const replay: SessionViewInput[] = [
        { _tag: 'local', runsHere: [], requests: [] },
        { _tag: 'subscriptions', set: [{ id: runId, fromSeq: 0 }] },
        {
          _tag: 'chunk',
          runId,
          rowId: 'reply',
          from: 0,
          to: text.length,
          text,
        },
        { _tag: 'replay.complete' },
        { _tag: 'drained', cursor: 6 },
      ];
      const tail: SessionViewInput[] = [{ _tag: 'drained', cursor: 7 }];
      const chunks = yield* frameSubscription(Stream.make(replay, tail)).pipe(
        Stream.chunks,
        Stream.runCollect,
      );
      expect(chunks.map((chunk) => chunk.length)).toEqual([2, 1, 2, 1]);
      const reads = yield* readsOf(
        Stream.fromIterable([...chunks.flat(), ...replay.slice(0, -1)]),
      ).pipe(Stream.runCollect);
      expect(reads).toEqual([replay, tail]);
    }),
);
