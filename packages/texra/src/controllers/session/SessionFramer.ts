/**
 * The service socket measures liveness by the messages it decodes. A long
 * replay sent as one NDJSON line can take longer than the ping timeout, so
 * send one input per message. The receiver still publishes complete reads:
 * an outcome in the listing must never arrive ahead of its transcript.
 */
import { Stream } from 'effect';

import type { SessionViewInput } from '@texra-ai/worldline/transcript';

/** One input per RPC chunk, regardless of how far the reader got ahead. */
export const frameSubscription = (
  reads: Stream.Stream<readonly SessionViewInput[]>,
): Stream.Stream<SessionViewInput> =>
  reads.pipe(
    Stream.flattenIterable,
    Stream.buffer({ capacity: 64, strategy: 'suspend' }),
    Stream.rechunk(1),
  );

/** Hold the inputs until their closing marker. A disconnected service's
 *  incomplete read ends with its stream. */
export const readsOf = <E, R>(
  inputs: Stream.Stream<SessionViewInput, E, R>,
): Stream.Stream<readonly SessionViewInput[], E, R> =>
  inputs.pipe(
    Stream.mapAccum(
      (): SessionViewInput[] => [],
      (held, input): readonly [SessionViewInput[], SessionViewInput[][]] => {
        held.push(input);
        return input._tag === 'replay.complete' || input._tag === 'drained'
          ? [[], [held]]
          : [held, []];
      },
    ),
  );
