/** Global, bounded CLI input history. Older entries are replaced, not archived. */
import {
  type Cause,
  Clock,
  Effect,
  Fiber,
  Queue,
  Result,
  Stream,
} from 'effect';
import type { Scope } from 'effect';

import { GlobalDatabase, INPUT_HISTORY_LIMIT } from '@texra-ai/worldline/node';
import {
  headOf,
  toErrorMessage,
  type InputHistoryRecord,
} from '@texra-ai/worldline/schemas';

import { writeTextStderr } from '@cli/runtime/platform/logSinks';

import { appendLocalNotice } from '../state/transcript';

/** The longest entry kept: a longer line is cut to this many characters. */
const INPUT_HISTORY_LINE_LIMIT = 4000;

/** Entries submitted and not yet stored. A person submits far slower than
 *  the store appends, so a submit waits for room only while the store is
 *  stuck. */
const PENDING_APPENDS = 64;

export interface InputHistory {
  /**
   * Add a nonempty entry: browsable at once, stored after the entries
   * submitted before it. A failed store is reported as a notice in the
   * chat, or on stderr once the chat has closed; an adjacent duplicate is
   * not stored again.
   */
  push(line: string): Effect.Effect<void>;
  reverseFind(
    needle: string,
    from?: number,
  ): { value: string; index: number } | undefined;
  at(index: number): string | undefined;
  length(): number;
}

/**
 * The process's global-root handle serves the history; browsing stays
 * synchronous. A stored history that cannot be read is returned as
 * `readFailure` for the caller to say so: this session's history starts
 * empty, and a later push may retry storage.
 *
 * One fiber in the caller's scope stores the entries in the order they were
 * submitted, and the scope's close waits until every submitted entry is
 * stored, so a line typed just before the chat exits is kept.
 */
export const loadInputHistory: Effect.Effect<
  { readonly history: InputHistory; readonly readFailure: Error | null },
  never,
  GlobalDatabase | Scope.Scope
> = Effect.gen(function* () {
  const database = yield* GlobalDatabase;
  const read = yield* Effect.result(database.inputHistory.read);
  let records: readonly InputHistoryRecord[] = Result.getOrElse(read, () => []);
  const appends = yield* Queue.bounded<InputHistoryRecord, Cause.Done>(
    PENDING_APPENDS,
  );
  // Ink owns the terminal until the scope closes.
  let closing = false;
  const storing = yield* Stream.fromQueue(appends).pipe(
    Stream.runForEach((record) =>
      // Global adjacency belongs to SQLite, not this CLI's cached view.
      database.inputHistory.append(record).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            const failure = `Input history could not be saved (${toErrorMessage(cause)}).`;
            if (closing) writeTextStderr(`texra: ${failure}`);
            else appendLocalNotice(failure);
          }),
        ),
      ),
    ),
    Effect.forkScoped,
  );
  yield* Effect.addFinalizer(() =>
    Effect.suspend(() => {
      closing = true;
      return Queue.end(appends).pipe(Effect.andThen(Fiber.await(storing)));
    }),
  );
  const history: InputHistory = {
    push: (line) =>
      Effect.gen(function* () {
        // A substring can retain an entire paste for the life of the chat.
        // Copy only the bounded prefix, preserving every UTF-16 code unit.
        const value = Buffer.from(
          headOf(line.trim(), INPUT_HISTORY_LINE_LIMIT),
          'utf16le',
        ).toString('utf16le');
        if (value.length === 0) return;
        const record = { at: yield* Clock.currentTimeMillis, value };
        // Keep submitted text browsable even when storage fails.
        if (records.at(-1)?.value !== value)
          records = [...records, record].slice(-INPUT_HISTORY_LIMIT);
        yield* Queue.offer(appends, record);
      }),
    reverseFind(needle, from) {
      if (!needle) return undefined;
      const start = from === undefined ? records.length - 1 : from - 1;
      for (let i = start; i >= 0; i--) {
        const record = records[i];
        if (record?.value.includes(needle)) {
          return { value: record.value, index: i };
        }
      }
      return undefined;
    },
    at(index) {
      return records[index]?.value;
    },
    length() {
      return records.length;
    },
  };
  return {
    history,
    readFailure: Result.isFailure(read) ? read.failure : null,
  };
});
