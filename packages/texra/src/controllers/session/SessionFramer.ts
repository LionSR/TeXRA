/**
 * The service acknowledges one RPC chunk at a time. A long NDJSON line
 * can exceed the parser's limit or the socket's liveness window. Send
 * short rows together and large rows alone, always ending a chunk at the
 * end of a read so a quiet project never leaves its last row waiting.
 */
import { Array as Arr, Channel, Stream } from 'effect';

import type { SessionViewInput } from '@texra-ai/worldline/transcript';

const FRAME_SIZE = 64 * 1024;

// Estimate unescaped JSON size without encoding rows twice. The budget
// leaves room for escaping and the RPC envelope. One large value costs
// only its length here and travels in its own frame.
function size(value: unknown): number {
  if (typeof value === 'string') return value.length + 2;
  if (value === null || typeof value !== 'object') return 16;
  let length = 2;
  const fields: readonly [string, unknown][] = Object.entries(value);
  for (const [key, field] of fields) {
    length += key.length + 4 + size(field);
    if (length >= FRAME_SIZE) break;
  }
  return length;
}

/** One bounded group per acknowledgement, in the order of the read. */
export const frameSubscription = (
  reads: Stream.Stream<readonly SessionViewInput[]>,
): Stream.Stream<SessionViewInput> =>
  Stream.flatMap(reads, (read) => {
    function* frames() {
      let chunk: SessionViewInput[] = [];
      let used = 0;
      for (const input of read) {
        const length = size(input);
        if (length + used > FRAME_SIZE && Arr.isArrayNonEmpty(chunk)) {
          yield chunk;
          chunk = [];
          used = 0;
        }
        chunk.push(input);
        used += length;
      }
      if (Arr.isArrayNonEmpty(chunk)) yield chunk;
    }
    return Stream.fromChannel(Channel.fromIterable(frames()));
  });

/** The listing can include a run's end before the transcript reaches
 *  it. Publish only complete reads and drop the last on disconnection. */
export const readsOf = <E, R>(
  inputs: Stream.Stream<SessionViewInput, E, R>,
): Stream.Stream<readonly SessionViewInput[], E, R> =>
  inputs.pipe(
    Stream.mapAccum(
      (): SessionViewInput[] => [],
      (held, input): readonly [SessionViewInput[], SessionViewInput[][]] => {
        held.push(input);
        return input._tag === 'drained' ? [[], [held]] : [held, []];
      },
    ),
  );
