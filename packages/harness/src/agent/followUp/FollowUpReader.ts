/**
 * One run's reader, and the rules of a run's input: whether a message is
 * queued for it ({@link sendVerdict}), whether what is queued obliges a
 * resume ({@link needsWake}), and which queued messages a run reads at each
 * point of its loop. The rows are the authority for messages; the reader
 * holds no copy of them and nothing here takes a row: a batch is consumed
 * by the `followup.consumed` rows its reader commits with the message it
 * became. A person's own requests of a running loop (a `/compact`, a model
 * switch) are no rows: the reader holds them in memory until the loop takes
 * them, as Codex holds them, and a process that exits first drops them.
 * A reader hands a step of the loop one reading of the input
 * ({@link InputReading}); with nothing to read it waits on the session log for
 * the next message queued for its run, for the time a note the run wrote to
 * itself is due, or for a request. Stopping a run interrupts its reader
 * with the rest of the loop.
 */
import { Clock, Effect, Latch, Option, Stream } from 'effect';

import { COMPACTION_REQUEST } from '@agent/runtime/run/compaction';
import type { CommitOrdinal, RunId } from '@shared/schemas';
import type { QueuedFollowUp } from '@shared/session/runRows';
import type { DeliveryState, InboxState } from '@shared/session/runRowsShape';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { wakeNoteOf } from './followUpMessages';
import type { InboxItem } from './Inbox';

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
 * Whether a message from `from`, committed at `commit`, obliges a resume of
 * a run no fiber drives. While the run's current lifecycle has not ended
 * (it waits on a child, or its fiber left without an end), any run's
 * message wakes it, as the user's does, and so it does once the run ended,
 * except after a user's Stop (that lifecycle's `run.stop` says `user`):
 * then only the user's message committed after that stop wakes it, so no
 * run undoes a person's stop. A resumed run that crashed carries no end, so
 * no earlier Stop of it holds a message back. A host's notification wakes
 * nothing: it is read by a run already running. A run's own note wakes it
 * as a run's message does, once it is readable.
 */
const wakes = (
  { end, stop }: Pick<InboxState, 'end' | 'stop'>,
  from: QueuedFollowUp['content']['from'],
  commit: number,
): boolean => {
  if (from.kind === 'notification') return false;
  const stopped = end !== null && stop?.reason === 'user';
  return !stopped || (from.kind === 'user' && commit > stop.commit);
};

/**
 * Whether a run's pending input obliges a resume of it when no fiber here
 * drives it, from its input rows (`followup.queued`, `followup.consumed`,
 * `run.activate`, `run.end`), over the messages readable at idle when the
 * clock says `now` ({@link wakes}). A closed input obliges none.
 */
export function needsWake(input: InboxState, now: number): boolean {
  return (
    !input.inputClosed &&
    readableMessages(input.followUps, now).ready.some(({ commit, content }) =>
      wakes(input, content.from, commit),
    )
  );
}

/**
 * What a run's input rows say of one send: the row is queued; it repeats a
 * row already sent under its id (`queued`: still unread); or it is refused,
 * writing nothing. `closed`: the run was deleted or its input closed.
 * `stopped`: a run's message to a run its user stopped, which would wait
 * unread until the user continues that run; a child's report is not such a
 * message and stays queued for that resume.
 */
export type SendVerdict =
  | { readonly kind: 'queue' }
  | { readonly kind: 'replay'; readonly queued: boolean }
  | { readonly kind: 'refused'; readonly reason: 'closed' | 'stopped' };

/** The verdict on sending `item` to the run whose input rows are `input`:
 *  the one rule every send, a plugin's and a child's report included, is
 *  decided by, in the job that commits it. */
export function sendVerdict(
  input: DeliveryState | null,
  item: InboxItem,
): SendVerdict {
  if (!input || input.inputClosed) return { kind: 'refused', reason: 'closed' };
  if (input.previous) return { kind: 'replay', queued: input.previous.queued };
  const { from } = item;
  if (
    from.kind === 'run' &&
    !('delivery' in item) &&
    !wakes(input, from, Infinity)
  )
    return { kind: 'refused', reason: 'stopped' };
  return { kind: 'queue' };
}

/**
 * What a run reads from its input: the messages readable at this point, or
 * a text the loop itself supplies (a `/compact`, which goes before any
 * message, a Stop hook's block), which never shares a batch with messages.
 */
export type FollowUpBatch =
  | {
      readonly kind: 'followUps';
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
      const followUps =
        at === 'turn'
          ? ready
          : ready.filter((row) => row.holdUntil === undefined);
      return followUps.length > 0 ? { kind: 'followUps', followUps } : null;
    },
    pending: compacting || ready.length > 0,
    from,
    nextDue,
  };
};

/** Sleep until the clock reads `due`, in epoch milliseconds. The clock is
 *  read again after each sleep: one set back leaves time to wait. */
const sleepUntil = (due: number): Effect.Effect<void> =>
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

  /** The model switch asked since the last take, taken. */
  takeModel(): string | undefined {
    const { model } = this;
    this.model = undefined;
    return model;
  }

  /** Whether a `/compact` was asked since the last take, taken. */
  takeCompact(): boolean {
    const { compacting } = this;
    this.compacting = false;
    return compacting;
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
   *  found, or for a model switch asked meanwhile (`model`, which the loop
   *  takes and goes on waiting). The session log closing ends the wait. */
  readonly next = (
    seen: InputReading,
  ): Effect.Effect<FollowUpBatch | { readonly kind: 'model' } | null> =>
    Effect.gen({ self: this }, function* () {
      for (let input = seen; ; input = yield* this.read) {
        if (this.model !== undefined) return { kind: 'model' } as const;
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
