// Failure mode: a whole replay batch crossing the wire as one frame. A
// transcript of a few hundred tool results is one NDJSON line of tens of
// megabytes, which takes longer to arrive than the transport's liveness
// window counts as silence, so the client drops a healthy connection,
// reconnects, asks for the replay again and drops it again. And the
// receiver applying those frames one by one: a replay's listing (a run's
// end included) would publish before the run's transcript, so a reader
// that stops on the outcome (`texra tasks attach`) stops with nothing.

// Third-party imports
import { it } from '@effect/vitest';
import { Effect, Stream } from 'effect';
import { expect } from 'vitest';

// Local imports
import type { SessionViewInput } from '@texra-ai/worldline/transcript';
import {
  frameSubscription,
  readsOf,
} from '@texra/controllers/session/SessionFramer';

const existence = { checkedAggregateIds: [], present: [], unreadable: [] };

it.effect(
  'each input of a replay batch crosses the wire as its own frame',
  () =>
    Effect.gen(function* () {
      const batch: SessionViewInput[] = [
        { _tag: 'debug', enabled: false },
        { _tag: 'local', runsHere: [] },
        { _tag: 'drained', cursor: 7, existence },
      ];
      const chunks = yield* frameSubscription(Stream.make(batch)).pipe(
        Stream.chunks,
        Stream.runCollect,
      );
      expect(chunks).toEqual(batch.map((input) => [input]));
      // The receiver publishes the read whole, including its cursor, and
      // drops a partial read when the connection ends.
      const reads = yield* readsOf(
        Stream.fromIterable([...chunks.flat(), batch[0]]),
      ).pipe(Stream.runCollect);
      expect(reads).toEqual([batch]);
    }),
);
