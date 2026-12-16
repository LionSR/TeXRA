/**
 * The session accepts messages and schedules the runs that should read them.
 * Pending input lives in the log. A send and a run releasing its id both
 * check the recipient, so a message arriving as a run exits cannot be lost.
 */
// Third-party imports
import { Clock, Context, Effect } from 'effect';

// Local imports
import type { LiveRun } from '@agent/runtime/runs';
import { continuationOf } from '@agent/storage/continuation';
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { SessionViewAccess } from '@shared/session/runHistory';
import { logFailure } from '@logger/effectLog';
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
import type { RunRows } from '@shared/session/runRowsShape';
import type { RuntimeCommand } from '@shared/session/runtimeRequest';
import type { RunInputDraft } from '@shared/session/runState';
import { consumedRow } from '@shared/session/runFacts';
import type {
  LogWriteError,
  SessionLogShape,
} from '@shared/session/sessionLog';
import { needsWake, sendVerdict, type SendVerdict } from './FollowUpReader';
import { queuedRow, wakeNotes, type WakeNote } from './followUpMessages';

const CHANNEL = 'Inbox';

/** What a run's input rows refused a send for, as its sender is told. */
const REFUSED_SEND = {
  closed: describeRefusal({ kind: 'missing', record: 'run' }),
  stopped:
    "Its user stopped this run, and only the user's own message continues it.",
} as const satisfies Record<
  Extract<SendVerdict, { kind: 'refused' }>['reason'],
  string
>;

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
interface SubmitFollowUpOptions<E> extends Pick<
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
    E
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

/** A send decided inside a job: the row it queues, if any, and the verdict
 *  that decided it. */
type Acceptance = { rows: readonly RunInputDraft[]; sent: SendVerdict };

/** Credentials travel only with the task that accepted the message. */
interface MessageKeys {
  readonly createdAt: CommitOrdinal;
  readonly values: Readonly<Record<string, string>>;
}

/** The session's durable input and the recipients waiting on each run. */
export class SessionInbox {
  private readonly log: SessionLogShape;
  private readonly held: (runId: RunId) => LiveRun | undefined;
  private readonly wake: (runId: RunId, keys?: MessageKeys) => void;
  private readonly sends = new Map<RunId, PerKeyLane>();
  // Once a loop exits it can no longer read new input. The client
  // sending it then and the recipients of its report wait for this
  // particular fiber to release the id, even if a finalizer fails.
  private readonly pending = new WeakMap<
    LiveRun,
    {
      keys?: MessageKeys;
      recipients?: readonly RunId[];
    }
  >();
  /** Pending messages and the lifecycle that governs them. */
  readonly read: SessionLogShape['inbox'];

  constructor(
    log: SessionLogShape,
    held: SessionInbox['held'],
    resume: SessionInbox['wake'],
  ) {
    this.log = log;
    this.read = log.inbox;
    this.held = held;
    this.wake = (id, keys) => {
      const live = held(id);
      if (!live || live.phase === 'opening') resume(id, keys);
      else if (live.phase === 'ending' && keys)
        this.pending.set(live, { ...this.pending.get(live), keys });
    };
  }

  /** Accept a message in submission order, including any slow attachment
   *  reads. The session owns the wake once the message has committed. */
  submit<E = never>(
    runId: RunId,
    item: InboxItem,
    options: SubmitFollowUpOptions<E> = {},
  ): Effect.Effect<
    SubmitFollowUpResult,
    E | DatabaseReadFailed | LogWriteError,
    SessionViewAccess
  > {
    const failed = (message: string) =>
      ({ status: 'failed', message }) as const;
    return Effect.suspend(() => {
      // The run must already exist before we wait for any earlier sender.
      const submitted = this.log.now();
      return Effect.gen({ self: this }, function* () {
        const view = yield* SessionViewAccess;
        const { target } = options;
        if (target && target.historyId !== view.historyId)
          return failed(REFUSED_SEND.closed);
        const through = this.log.now();
        const facts = yield* this.log.facts(runId);
        if (
          !facts?.start ||
          facts.start.commit > submitted ||
          (target && target.createdAt !== facts.start.commit)
        )
          return failed(REFUSED_SEND.closed);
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
        } else if (facts.stop !== null && facts.end === null) {
          // A message arriving during a stop must see the committed end.
          yield* live.drained;
        }
        const { prepare, holdUntil, skills, apiKeys } = options;
        const createdAt = facts.start.commit;
        const prepared = prepare === undefined ? {} : yield* prepare;
        return yield* this.send(
          runId,
          { ...item, ...prepared },
          { holdUntil, skills, accepted: { through, facts } },
        ).pipe(
          Effect.map((sent) => {
            if (sent.kind === 'refused')
              return failed(REFUSED_SEND[sent.reason]);
            // The holder may have left during preparation. Schedule the wake
            // before releasing the sender, without waiting for the new run.
            this.wake(runId, apiKeys && { createdAt, values: apiKeys });
            return {
              status: sent.kind === 'replay' || live ? 'sent' : 'queued',
            } as const;
          }),
          Effect.uninterruptible,
        );
      }).pipe(withPerKeyLane(this.sends, runId));
    });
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
    this.wake(runId, pending?.keys);
    if (parent !== undefined) this.wake(parent);
    for (const id of pending?.recipients ?? [])
      if (id !== parent && id !== runId) this.wake(id);
  }

  /** Append one message to the run's input in one job, as its rows decide
   *  (`sendVerdict`): a refused send and a replay write nothing. A queued
   *  row is read by the run a fiber here drives, or by its next resume,
   *  which the session starts when the row obliges one ({@link owesResume}). */
  send(
    runId: RunId,
    item: InboxItem,
    options: SendOptions = {},
  ): Effect.Effect<SendVerdict, LogWriteError | DatabaseReadFailed> {
    return this.log.transact((append) =>
      Effect.gen({ self: this }, function* () {
        const { rows, sent } = yield* this.acceptance(runId, item, options);
        if (rows.length > 0) yield* append(rows);
        return sent;
      }),
    );
  }

  /** Whether pending input requires the idle run to resume. A failed
   *  read leaves the input in place and reports the failure. */
  owesResume(runId: RunId): Effect.Effect<boolean | undefined> {
    // The sender has committed its input and a departing holder has
    // committed its end. Presentation of unrelated notices can lag both.
    return Effect.flatMap(this.read(runId), (input) =>
      Effect.map(Clock.currentTimeMillis, (now) => needsWake(input, now)),
    ).pipe(
      Effect.catch((error) =>
        Effect.as(
          logFailure(
            CHANNEL,
            `Run ${runId} was not woken; an explicit Resume delivers what is queued`,
          )(error),
          undefined,
        ),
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
        const note = wakeNotes((yield* this.read(runId)).followUps).find(
          (pending) => pending.id === id,
        );
        if (note === undefined) return null;
        yield* append(cancelWakeRows(runId, [note]));
        return note;
      }),
    );
  }

  /** One send decided in the caller's job: the verdict of the run's input
   *  rows on it, and the row the job appends with its own when the verdict
   *  queues it (see {@link send}). */
  acceptance(
    runId: RunId,
    item: InboxItem,
    options: SendOptions,
  ): Effect.Effect<Acceptance, DatabaseReadFailed> {
    // The job cannot overlap a write. Reuse the status read at submission
    // unless the log advanced or a delivery id needs its own replay check.
    const { accepted } = options;
    const unchanged = accepted && accepted.through === this.log.now();
    const read: ReturnType<SessionLogShape['delivery']> =
      unchanged && item.deliveryId === undefined
        ? Effect.succeed(accepted.facts)
        : this.log.delivery(
            runId,
            item.deliveryId,
            unchanged ? undefined : accepted?.facts.start?.commit,
          );
    return Effect.map(read, (input) => {
      const sent = sendVerdict(input, item);
      if (sent.kind !== 'queue') return { rows: [], sent };
      const row = queuedRow(item, options.holdUntil, options.skills);
      return {
        rows: [{ type: 'followup.queued', aggregateId: runId, ...row }],
        sent,
      };
    });
  }
}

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
