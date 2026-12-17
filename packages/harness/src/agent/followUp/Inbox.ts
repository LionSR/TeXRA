/**
 * The session accepts messages and schedules the runs that should read them.
 * Pending input lives in the log. A send and a run releasing its id both
 * check the recipient, so a message arriving as a run exits cannot be lost.
 */
// Third-party imports
import { Context, Effect } from 'effect';

// Local imports
import type { LiveRun } from '@agent/runtime/runs';
import { continuationOf } from '@agent/storage/continuation';
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  describeRefusal,
  type ChildRunDelivery,
  type CommitOrdinal,
  type FollowUpSender,
  type RunId,
  type StoredMedia,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { DraftBlob } from '@shared/session/historyTurns';
import type { DeliveryState, RunRows } from '@shared/session/runRowsShape';
import { Rejected, type RuntimeCommand } from '@shared/session/runtimeRequest';
import type { RunInputDraft } from '@shared/session/runState';
import { consumedRow } from '@shared/session/runFacts';
import type {
  LogWriteError,
  SessionLogShape,
} from '@shared/session/sessionLog';
import { wakeNotes, type WakeNote } from './followUpMessages';

const CLOSED = describeRefusal({ kind: 'missing', record: 'run' });

/** One message a producer sends: a text, with what surfaces show instead
 *  (`displayText`) and a user's media (e.g. pasted images) with its blobs
 *  (`attachedMedia`); or a child's delivery to its parent, whose facts its
 *  row keeps typed. */
export type InboxItem = (
  | {
      readonly text: string;
      readonly displayText?: string;
      readonly media?: readonly StoredMedia[];
      readonly blobs?: readonly DraftBlob[];
    }
  | { readonly delivery: ChildRunDelivery }
) & {
  readonly from: FollowUpSender;
  /** Identity of a delivery its producer may repeat (a child's result):
   *  the row's `followUpId`, so a replay writes nothing. */
  readonly deliveryId?: string;
};

/**
 * Three outcomes: the input reached a running loop, it waits in the run's
 * queue for its next turn (the resume the send started, or an explicit
 * one), or it was not accepted, with the words that say why. A delivery the
 * acceptance boundary had already accepted is `sent`. A resume the input
 * started that the run refused is told by the resume itself.
 */
export type SubmitFollowUpResult =
  | { status: 'sent' }
  | { status: 'queued' }
  | { status: 'failed'; message: string };

type UserMessage = Extract<RuntimeCommand, { kind: 'followUp.send' }>;

/** The selected recipient and preparation of a user's message. */
interface SubmitFollowUpOptions<E, R> extends Pick<
  UserMessage,
  'target' | 'holdUntil' | 'apiKeys' | 'skills'
> {
  /** What the message's read files add to it, read in the run's send lane
   *  once the message is accepted, so a slow read never lets a later message
   *  commit first: its media, and the text its activated skills lead. */
  readonly prepare?: Effect.Effect<
    Partial<
      Pick<
        Extract<InboxItem, { readonly text: string }>,
        'text' | 'displayText' | 'media' | 'blobs'
      >
    >,
    E,
    R
  >;
}

/** A plugin submits input to one run. The session queues the message and
 *  starts the run if it needs to read it. */
export interface RunInbox {
  /** Deliver `item` to the run. */
  readonly send: (
    item: InboxItem,
  ) => Effect.Effect<SubmitFollowUpResult, Error>;
}

type SendOptions = Pick<UserMessage, 'holdUntil' | 'skills'> & {
  readonly accepted?: {
    readonly through: CommitOrdinal;
    readonly facts: RunRows;
  };
};

/** Credentials travel only with the task that accepted the message. */
export interface MessageKeys {
  readonly createdAt: CommitOrdinal;
  readonly values: Readonly<Record<string, string>>;
}

/** The session's durable input and the recipients waiting on each run. */
export class SessionInbox {
  private readonly log: SessionLogShape;
  private readonly held: (runId: RunId) => LiveRun | undefined;
  private readonly wake: (runId: RunId, keys?: MessageKeys) => void;
  private readonly sends = new Map<RunId, PerKeyLane>();
  // An opening may fail before it reads any input. A loop that has exited
  // cannot read it either. Hand off once on release of this precise fiber.
  private readonly pending = new WeakMap<
    LiveRun,
    {
      keys?: MessageKeys;
      recipients?: readonly RunId[];
    }
  >();

  constructor(
    log: SessionLogShape,
    held: SessionInbox['held'],
    resume: SessionInbox['wake'],
  ) {
    this.log = log;
    this.held = held;
    this.wake = (id, keys) => {
      const live = held(id);
      if (!live) return resume(id, keys);
      if (live.phase === 'running' && !live.stopping) return;
      const pending = this.pending.get(live);
      this.pending.set(live, {
        ...pending,
        keys: keys ?? pending?.keys,
      });
    };
  }

  /** Accept a message in submission order, including any slow attachment
   *  reads. The session owns the wake once the message has committed. */
  submit<E = never, R = never>(
    runId: RunId,
    item: InboxItem,
    options: SubmitFollowUpOptions<E, R> = {},
  ): Effect.Effect<
    SubmitFollowUpResult,
    E | DatabaseReadFailed | LogWriteError,
    SessionViewAccess | R
  > {
    const failed = (message: string) =>
      ({ status: 'failed', message }) as const;
    return Effect.suspend(() => {
      // The run must already exist before we wait for any earlier sender.
      const submitted = this.log.now();
      return Effect.gen({ self: this }, function* () {
        const view = yield* SessionViewAccess;
        const { target } = options;
        if (target && target.historyId !== view.reader.historyId)
          return failed(CLOSED);
        const through = this.log.now();
        const facts = yield* this.log.facts(runId);
        if (
          !facts?.start ||
          facts.start.commit > submitted ||
          (target && target.createdAt !== facts.start.commit)
        )
          return failed(CLOSED);
        if (!facts.start.takesFollowUps) {
          return failed(
            `This run ran once and takes no messages. ${
              view.run(runId)?.actions.includes('fork')
                ? 'Continue it as a fork, or start'
                : 'Start'
            } a new agent task.`,
          );
        }
        const live = this.held(runId);
        if (!live) {
          const { failed: reason } = continuationOf(facts);
          if (reason) return failed(describeRefusal(reason));
        } else if (live.stopping && facts.stop !== null && facts.end === null) {
          // A message arriving during a stop must see the committed end.
          yield* live.drained;
        }
        const { prepare, holdUntil, skills, apiKeys } = options;
        const createdAt = facts.start.commit;
        // A send may wait for another send or an attachment. Only a run
        // that already existed at submission can be the sender.
        let { from } = item;
        if (from.kind === 'run') {
          const sender = view.record(from.runId)?.start;
          from = {
            ...from,
            uid: sender && sender.commit <= submitted ? sender.uid : undefined,
          };
        }
        const prepared = prepare === undefined ? {} : yield* prepare;
        return yield* this.send(
          runId,
          { ...item, ...prepared, from },
          { holdUntil, skills, accepted: { through, facts } },
        ).pipe(
          Effect.map((queued) => {
            // The holder may have left during preparation. Schedule the wake
            // before releasing the sender, without waiting for the new run.
            this.wake(
              runId,
              item.from.kind === 'user'
                ? { createdAt, values: apiKeys ?? {} }
                : undefined,
            );
            return {
              status: queued && !live ? 'queued' : 'sent',
            } as const;
          }),
          Effect.catchTag('Rejected', ({ reason }) =>
            Effect.succeed(failed(reason)),
          ),
          Effect.uninterruptible,
        );
      }).pipe(withPerKeyLane(this.sends, runId));
    });
  }

  /** The loop will read its own queue. No later activation can use the
   *  credentials of a message that joined this opening. */
  opened(run: LiveRun): void {
    this.pending.delete(run);
  }

  /** A report waits for its sender to release its id. A recovered child
   *  has no sender left here, so its recipients can run immediately. */
  delivered(runId: RunId | undefined, recipients: readonly RunId[]): void {
    const sender = runId === undefined ? undefined : this.held(runId);
    if (sender)
      this.pending.set(sender, { ...this.pending.get(sender), recipients });
    else for (const id of recipients) this.wake(id);
  }

  /** Check the sender's queue, its parent even for an awaited call, and
   *  every other run its report reached. Each id is checked only once. */
  released(runId: RunId, sender: LiveRun, parent: RunId | undefined): void {
    const pending = this.pending.get(sender);
    this.pending.delete(sender);
    if (sender.phase === 'opening') {
      if (pending) this.wake(runId, pending.keys);
      return;
    }
    this.wake(runId, pending?.keys);
    if (parent !== undefined) this.wake(parent);
    for (const id of pending?.recipients ?? [])
      if (id !== parent && id !== runId) this.wake(id);
  }

  /** Decide and append together. A repeated delivery writes nothing. */
  send(runId: RunId, item: InboxItem, options: SendOptions = {}) {
    return this.log.transact((append) =>
      Effect.flatMap(queueMessage(this.log, runId, item, options), (rows) =>
        rows.length ? Effect.as(append(rows), true) : Effect.succeed(false),
      ),
    );
  }

  /** Drop the run's pending wake note `id`, unread, in one job
   *  ({@link cancelWakeRows}). Answers the note, or null when the run has
   *  none pending under that id. */
  cancelWake(
    runId: RunId,
    id: string,
  ): Effect.Effect<WakeNote | null, LogWriteError | DatabaseReadFailed> {
    return this.log.transact((append) =>
      Effect.gen({ self: this }, function* () {
        const note = wakeNotes((yield* this.log.inbox(runId)).followUps).find(
          (pending) => pending.id === id,
        );
        if (note === undefined) return null;
        yield* append(cancelWakeRows(runId, [note]));
        return note;
      }),
    );
  }
}

/** Decide one send inside the transaction that will write it. A child
 *  report uses its end transaction. Ordinary messages use their own. */
export const queueMessage = Effect.fnUntraced(function* (
  log: SessionLogShape,
  runId: RunId,
  item: InboxItem,
  { accepted, holdUntil, skills }: SendOptions = {},
): Effect.fn.Return<readonly RunInputDraft[], Rejected | DatabaseReadFailed> {
  const { from, deliveryId } = item;
  // With no intervening commit, only a repeated delivery needs a lookup.
  const unchanged = accepted && accepted.through === log.now();
  const input: DeliveryState | null =
    unchanged && deliveryId === undefined
      ? accepted.facts
      : yield* log.delivery(
          runId,
          deliveryId,
          unchanged ? undefined : accepted?.facts.start?.commit,
        );
  if (!input || input.inputClosed)
    return yield* new Rejected({ reason: CLOSED });
  if (input.delivered) return [];
  // A report may wait for an explicit resume. Another task cannot send
  // new work to a task its user stopped.
  if (input.pausedAt !== null && from.kind === 'run' && !('delivery' in item))
    return yield* new Rejected({
      reason:
        "Its user stopped this run, and only the user's own message continues it.",
    });
  const row = {
    type: 'followup.queued',
    aggregateId: runId,
    followUpId: deliveryId ?? crypto.randomUUID(),
    holdUntil: holdUntil ?? (from.kind === 'notification' ? 'turn' : undefined),
  } as const;
  if ('delivery' in item)
    return [{ ...row, content: { delivery: item.delivery, from } }];
  const { text, displayText, media, blobs } = item;
  return [
    {
      ...row,
      blobs,
      content: {
        text,
        displayText,
        from,
        media: media && [...media],
        skills: skills && [...skills],
      },
    },
  ];
});

/** The rows that drop `notes` from `runId`'s queue unread:
 *  what the run's own cancel commits, and a stop of the run for every note
 *  it has pending. */
export const cancelWakeRows = (runId: RunId, notes: readonly WakeNote[]) =>
  notes.map(({ id }) => consumedRow(runId, id, 'dropped'));

/** The session's follow-up inbox ({@link SessionInbox}): every run's input,
 *  which every message to a run is accepted through. Built once per session. */
export class Inbox extends Context.Service<Inbox, SessionInbox>()(
  '@texra-ai/worldline/session/Inbox',
) {}
