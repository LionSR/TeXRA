/**
 * The rules of a run's input, and one run's reader. When a queued row is
 * readable and which readable rows a reader takes at each point of its loop
 * are decided here, and what a person's Stop does to each kind of input in
 * `followUp.ts` (`heldByStop`), which the session view reads too: the inbox
 * that accepts a send, the session that resumes a run for its input, the
 * stop that ends a run and every reader that takes a batch ask these rules,
 * and write none of their own.
 *
 * At each step the reader selects the messages due from the durable queue.
 * They remain there until the step commits the corresponding
 * `followup.consumed` rows with the message it constructed.
 *
 * A model switch, a `/compact` or a request to send a failed turn again
 * belongs only to the running loop. The reader keeps these requests in
 * memory. When there is nothing to read, it waits for a new message, a
 * scheduled note or a request. Stopping the run interrupts the wait.
 */
import { Clock, Effect, Option, Stream, TxRef } from 'effect';

import {
  followUpKind,
  heldByStop,
  type CommitOrdinal,
  type RunId,
} from '@shared/schemas';
import type { QueuedFollowUp } from '@shared/session/runRows';
import { takesMessages, type InboxState } from '@shared/session/runRowsShape';
import type { SessionLogShape } from '@shared/session/sessionLog';
import { wakeNoteOf } from './followUpMessages';

/** The message a `/compact` on an idle run wakes it with; the compaction at
 *  that turn's request boundary takes the request. */
const COMPACTION_REQUEST =
  'The user requested immediate context compaction. Do not start a new task. Continue only far enough for the runtime to process any available compaction, and do not claim that compaction has completed.';

/** Messages due by `now`, in commit order: a run's own note from its due
 *  time, any other at once. `nextDue` is the next time a waiting reader
 *  must check again even if nothing else is sent. */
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
 * The messages a reader takes from `ready` at `at`, in commit order. Within
 * a turn (`request`) a message held for the turn's end stays queued. A
 * message a service delivered is read alone at a turn's end: the service
 * matches one reply to each delivery. Later messages stay for the next read.
 */
function taken(
  ready: readonly QueuedFollowUp[],
  at: 'request' | 'turn',
): QueuedFollowUp[] {
  const followUps: QueuedFollowUp[] = [];
  for (const row of ready) {
    const { from } = row.content;
    if (from.kind === 'user' && from.source?.deliveryId !== undefined) {
      if (at === 'request') continue;
      if (!followUps.length) followUps.push(row);
      break;
    }
    if (at === 'turn' || row.holdUntil === undefined) followUps.push(row);
  }
  return followUps;
}

/** What a run that answers one turn per activation takes from its pending
 *  `rows` when the clock reads `now`: what a reader takes at a turn's end.
 *  What it leaves wakes the run again once the turn has ended. */
export const turnInput = (
  rows: readonly QueuedFollowUp[],
  now: number,
): QueuedFollowUp[] => taken(readableMessages(rows, now).ready, 'turn');

/**
 * Whether the inbox holds a message that starts the run's reader: one
 * readable now, of a run that takes messages, that a person's Stop does not
 * hold back (`heldByStop`). Earlier messages stay in order for that reader.
 */
export function needsWake(
  { start, inputClosed, pausedAt, followUps }: InboxState,
  now: number,
): boolean {
  if (inputClosed || start === null || !takesMessages(start)) return false;
  const waking = followUps.filter(
    ({ content, commit }) =>
      !heldByStop(followUpKind(content), commit, pausedAt),
  );
  return readableMessages(waking, now).ready.length > 0;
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

/** Whether the person wrote any of `batch`. */
export const isFromPerson = (batch: FollowUpBatch): boolean =>
  batch.kind === 'followUps' &&
  batch.followUps.some(({ content }) => content.from.kind === 'user');

/**
 * A run's input as one read of its rows found it, with whether a `/compact`
 * waited then: what a step of the loop decides from, so a step reads the
 * input once.
 */
export interface InputReading {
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
      if (compacting) return null;
      const followUps = taken(ready, at);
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

/** What was asked of the loop beside messages, until it takes it. */
interface Asked {
  /** The model its next model call switches to: the latest asked wins. */
  readonly model: string | undefined;
  /** A `/compact` waits for its next request. */
  readonly compacting: boolean;
  /** A person asked for the failed turn again. */
  readonly retrying: boolean;
}

/**
 * One run's reader over its pending rows: a row an earlier process left
 * queued and one sent while this run runs arrive the same way, in commit
 * order.
 */
export const followUpReader = Effect.fnUntraced(function* (
  runId: RunId,
  log: Pick<SessionLogShape, 'inbox' | 'changed' | 'now'>,
) {
  const asked = yield* TxRef.make<Asked>({
    model: undefined,
    compacting: false,
    retrying: false,
  });

  /** Whether the failed turn was asked again since the last take, taken. */
  const takeRetry = TxRef.modify(asked, (now) => [
    now.retrying,
    { ...now, retrying: false },
  ]);

  /** The run's input now, in one read of its committed rows. */
  const read = Effect.gen(function* () {
    const from = log.now();
    const { followUps } = yield* Effect.orDie(log.inbox(runId));
    const { compacting } = yield* TxRef.get(asked);
    return inputOf(followUps, from, yield* Clock.currentTimeMillis, compacting);
  });

  /** Wait between turns for the next batch, starting from what `seen`
   *  found, or for a request that is no message: a model switch (`model`,
   *  which the loop takes and goes on waiting), or the failed turn again
   *  (`retry`). The session log closing ends the wait. */
  const next = Effect.fnUntraced(function* (
    seen: InputReading,
  ): Effect.fn.Return<
    | FollowUpBatch
    | { readonly kind: 'model' }
    | { readonly kind: 'retry' }
    | null
  > {
    for (let input = seen; ; input = yield* read) {
      const { model, compacting } = yield* TxRef.get(asked);
      if (model !== undefined) return { kind: 'model' };
      if (yield* takeRetry) return { kind: 'retry' };
      if (compacting) return { kind: 'synthetic', text: COMPACTION_REQUEST };
      const readable = input.batch('turn');
      if (readable !== null) return readable;
      const arrived = yield* Effect.raceAllFirst([
        log.changed({ runId, kind: 'input' }).pipe(
          Stream.filter((head) => head > input.from),
          Stream.runHead,
          Effect.map(Option.isSome),
        ),
        Effect.tx(
          Effect.flatMap(TxRef.get(asked), (now) =>
            now.model !== undefined || now.compacting || now.retrying
              ? Effect.succeed(true)
              : Effect.txRetry,
          ),
        ),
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

  return {
    read,
    next,
    /** Ask the loop to switch to `model` at its next model call; one
     *  waiting for input switches at once. */
    switchModel: (model: string) =>
      TxRef.update(asked, (now) => ({ ...now, model })),
    /** Ask the loop to compact its history at its next request; one waiting
     *  for input wakes for it. */
    compact: TxRef.update(asked, (now) => ({ ...now, compacting: true })),
    /** Ask the loop, waiting after a failed turn, to send it again. */
    retry: TxRef.update(asked, (now) => ({ ...now, retrying: true })),
    takeRetry,
    /** The model switch asked and not decided yet. The run's end commits one
     *  still here once the loop has gone. */
    askedModel: Effect.map(TxRef.get(asked), ({ model }) => model),
    /** The loop applied or refused the switch to `model`. One asked meanwhile
     *  is still to decide. */
    modelDecided: (model: string | undefined) =>
      TxRef.update(asked, (now) =>
        now.model === model ? { ...now, model: undefined } : now,
      ),
    /** Whether a `/compact` was asked since the last take, taken. */
    takeCompact: TxRef.modify(asked, (now) => [
      now.compacting,
      { ...now, compacting: false },
    ]),
  };
});

export type FollowUpReader = Effect.Success<ReturnType<typeof followUpReader>>;
