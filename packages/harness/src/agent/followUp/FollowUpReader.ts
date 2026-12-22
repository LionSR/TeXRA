/**
 * The session uses {@link needsWake} to decide when to resume a run. At
 * each step its reader selects the messages due from the durable queue.
 * They remain there until the step commits the corresponding
 * `followup.consumed` rows with the message it constructed.
 *
 * A model switch, a `/compact` or a request to send a failed turn again
 * belongs only to the running loop. The reader keeps these requests in
 * memory. When there is nothing to read, it waits for a new message, a
 * scheduled note or a request. Stopping the run interrupts the wait.
 */
import { Clock, Effect, Latch, Option, Stream } from 'effect';

import type { CommitOrdinal, RunId } from '@shared/schemas';
import type { QueuedFollowUp } from '@shared/session/runRows';
import { takesMessages, type InboxState } from '@shared/session/runRowsShape';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { wakeNoteOf } from './followUpMessages';

/** The message a `/compact` on an idle run wakes it with; the compaction at
 *  that turn's request boundary takes the request. */
const COMPACTION_REQUEST =
  'The user requested immediate context compaction. Do not start a new task. Continue only far enough for the runtime to process any available compaction, and do not claim that compaction has completed.';

/** Messages due by `now`, in commit order, and the next time a waiting
 *  reader must check again even if nothing else is sent. */
function readableMessages(rows: readonly QueuedFollowUp[], now: number) {
  let nextDue: number | undefined;
  const ready = rows.filter((row) => {
    const due = wakeNoteOf(row)?.due;
    if (due === undefined || due <= now) return true;
    if (nextDue === undefined || due < nextDue) nextDue = due;
    return false;
  });
  return { ready, nextDue };
}

/**
 * Whether the inbox holds a message that starts the run's reader. After a
 * Stop, only a newer user message can wake the run until its next activation.
 * Earlier messages stay in order for that reader.
 */
export function needsWake(
  { start, inputClosed, pausedAt, followUps }: InboxState,
  now: number,
): boolean {
  return (
    !inputClosed &&
    start !== null &&
    takesMessages(start) &&
    followUps.some((row) => {
      const { kind } = row.content.from;
      if (pausedAt !== null && (kind !== 'user' || row.commit <= pausedAt))
        return false;
      const due = wakeNoteOf(row)?.due;
      return due === undefined || due <= now;
    })
  );
}

/**
 * What a run reads from its input: the messages readable at this point, or
 * a text the loop itself supplies (a `/compact`, which goes before any
 * message, a Stop hook's block), which never shares a batch with messages.
 */
export type FollowUpBatch =
  | {
      readonly kind: 'followUps';
      /** The log head before selection. A cancellation must be newer. */
      readonly from: CommitOrdinal;
      readonly followUps: readonly QueuedFollowUp[];
    }
  | { readonly kind: 'synthetic'; readonly text: string };

/**
 * A run's input as one read of its rows found it, with whether a `/compact`
 * waited then: what a step of the loop decides from, so a step reads the
 * input once.
 */
interface InputReading {
  /** A request within a turn leaves held messages for the turn's end.
   *  A pending `/compact` takes precedence over all messages. */
  readonly batch: (
    at: 'request' | 'turn',
  ) => Extract<FollowUpBatch, { kind: 'followUps' }> | null;
  /** A message or a `/compact` is ready between turns. */
  readonly pending: boolean;
  /** Where the log stood before the read: a later row is above it. */
  readonly from: CommitOrdinal;
  /** When the run's earliest note not yet due becomes readable, in epoch
   *  milliseconds; undefined when none waits for its time. A time, not a
   *  delay: a wait that starts after the read sleeps until it, never for
   *  the delay the read saw. */
  readonly nextDue: number | undefined;
}

const inputOf = (
  rows: readonly QueuedFollowUp[],
  from: CommitOrdinal,
  now: number,
  compacting: boolean,
): InputReading => {
  const { ready, nextDue } = readableMessages(rows, now);
  return {
    batch: (at) => {
      if (compacting || ready.length === 0) return null;
      const followUps: QueuedFollowUp[] = [];
      for (const row of ready) {
        const { from } = row.content;
        // A service matches one reply to each delivery. Give it its own
        // turn, leaving later messages on the queue for the next read.
        if (from.kind === 'user' && from.source?.deliveryId !== undefined) {
          if (at === 'request') continue;
          if (!followUps.length) followUps.push(row);
          break;
        }
        if (at === 'turn' || row.holdUntil === undefined) followUps.push(row);
      }
      return followUps.length > 0
        ? { kind: 'followUps', from, followUps }
        : null;
    },
    pending: compacting || ready.length > 0,
    from,
    nextDue,
  };
};

/** Sleep until the clock reads `due`, in epoch milliseconds. The clock is
 *  read again after each sleep: one set back leaves time to wait. */
export const sleepUntil = (due: number): Effect.Effect<void> =>
  Effect.gen(function* () {
    for (;;) {
      const wait = due - (yield* Clock.currentTimeMillis);
      if (wait <= 0) return;
      yield* Effect.sleep(wait);
    }
  });

/** What a reader reads of the session's log. */
type ReaderLog = Pick<SessionLogShape, 'inbox' | 'changed' | 'now'>;

/**
 * One run's reader over its pending rows: a row an earlier process left
 * queued and one sent while this run runs arrive the same way, in commit
 * order.
 */
export class FollowUpReader {
  private readonly runId: RunId;
  private readonly log: ReaderLog;
  /** The model the loop's next model call switches to, the latest asked. */
  private model: string | undefined;
  /** A `/compact` waits for the loop's next request. */
  private compacting = false;
  /** A person asked for the failed turn again. */
  private retrying = false;
  /** Opened by a request, so a wait for input ends for it. */
  private readonly asked = Latch.makeUnsafe(false);

  constructor(runId: RunId, log: ReaderLog) {
    this.runId = runId;
    this.log = log;
  }

  /** Ask the loop to switch to `model` at its next model call; one waiting
   *  for input switches at once. The latest switch asked wins. */
  switchModel(model: string): void {
    this.model = model;
    Latch.openUnsafe(this.asked);
  }

  /** Ask the loop to compact its history at its next request; one waiting
   *  for input wakes for it. */
  compact(): void {
    this.compacting = true;
    Latch.openUnsafe(this.asked);
  }

  /** Ask the loop, waiting after a failed turn, to send it again. */
  retry(): void {
    this.retrying = true;
    Latch.openUnsafe(this.asked);
  }

  /** The model switch asked and not decided yet. The run's end commits one
   *  still here once the loop has gone. */
  get askedModel(): string | undefined {
    return this.model;
  }

  /** The loop applied or refused the switch to `model`. One asked meanwhile
   *  is still to decide. */
  modelDecided(model: string | undefined): void {
    if (this.model === model) this.model = undefined;
  }

  /** Whether a `/compact` was asked since the last take, taken. */
  takeCompact(): boolean {
    const { compacting } = this;
    this.compacting = false;
    return compacting;
  }

  /** Whether the failed turn was asked again since the last take, taken. */
  takeRetry(): boolean {
    const { retrying } = this;
    this.retrying = false;
    return retrying;
  }

  /** The run's input now, in one read of its committed rows. */
  readonly read: Effect.Effect<InputReading> = Effect.suspend(() => {
    const from = this.log.now();
    return Effect.all([
      this.log.inbox(this.runId),
      Clock.currentTimeMillis,
    ]).pipe(
      Effect.map(([{ followUps }, now]) =>
        inputOf(followUps, from, now, this.compacting),
      ),
      Effect.orDie,
    );
  });

  /** Wait between turns for the next batch, starting from what `seen`
   *  found, or for a request that is no message: a model switch (`model`,
   *  which the loop takes and goes on waiting), or the failed turn again
   *  (`retry`). The session log closing ends the wait. */
  readonly next = (
    seen: InputReading,
  ): Effect.Effect<
    | FollowUpBatch
    | { readonly kind: 'model' }
    | { readonly kind: 'retry' }
    | null
  > =>
    Effect.gen({ self: this }, function* () {
      for (let input = seen; ; input = yield* this.read) {
        if (this.model !== undefined) return { kind: 'model' } as const;
        if (this.takeRetry()) return { kind: 'retry' } as const;
        if (this.compacting)
          return { kind: 'synthetic', text: COMPACTION_REQUEST } as const;
        const readable = input.batch('turn');
        if (readable !== null) return readable;
        // No request waits: one asked from here on opens the latch again
        // and ends the wait.
        Latch.closeUnsafe(this.asked);
        const arrived = yield* Effect.raceAllFirst([
          this.log.changed({ runId: this.runId, kind: 'input' }).pipe(
            Stream.filter((head) => head > input.from),
            Stream.runHead,
            Effect.map(Option.isSome),
          ),
          Effect.as(this.asked.await, true),
          // A note the run wrote to itself becomes readable with no row
          // committed: the wait ends when its time comes, measured from
          // the clock as the wait starts (the step opened since the read
          // takes time, and the clock may have moved past the due time).
          ...(input.nextDue === undefined
            ? []
            : [Effect.as(sleepUntil(input.nextDue), true)]),
        ]);
        if (!arrived) return null;
      }
    });
}
