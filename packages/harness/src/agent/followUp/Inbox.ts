/**
 * The session's follow-up inbox: a run's input is its `followup.queued` rows
 * less its `followup.consumed` ones, read inside the job acting on them. The
 * publisher's one job at a time is the only lock; whether a send is queued
 * (`sendVerdict`) and when its row may be read (`holdUntil`) are decided
 * from those rows (`FollowUpReader`). The inbox keeps no record of who
 * reads: the run its session's registry holds reads its own rows.
 */
import { Clock, Context, Effect } from 'effect';

import { logFailure } from '@logger/effectLog';
import {
  type ChildRunDelivery,
  type FollowUpSender,
  type RunId,
  type StoredMedia,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { DraftBlob } from '@shared/session/historyTurns';
import type { RunInputDraft } from '@shared/session/runState';
import { consumedRow } from '@shared/session/runFacts';
import type { QueuedFollowUp } from '@shared/session/runRows';
import type {
  LogWriteError,
  SessionLogShape,
} from '@shared/session/sessionLog';
import type { KeyedLock } from '@utils/core/perKeyQueue';
import { needsWake, sendVerdict, type SendVerdict } from './FollowUpReader';
import { queuedRow, wakeNotes, type WakeNote } from './followUpMessages';

const CHANNEL = 'Inbox';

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

/** What a send asks of the row and of the run. */
interface SendOptions {
  /** When the row may be read (`readableMessages`). Absent: at once, or at
   *  the turn's end for a host's notification (`queuedRow`). */
  readonly hold?: QueuedFollowUp['holdUntil'];
  /** The skills the user activated with the message, which its row
   *  records; only a user's request names them. */
  readonly skills?: readonly string[];
}

/** A send decided inside a job: the row it queues, if any, and the verdict
 *  that decided it. */
type Acceptance = { rows: readonly RunInputDraft[]; sent: SendVerdict };

/** The session's follow-up inbox; see the module comment. */
export class SessionInbox {
  /** Each run's sends, accepted one at a time in call order. */
  readonly withSend: KeyedLock<RunId>;
  private readonly log: SessionLogShape;
  /** Pending messages and the lifecycle that governs them. */
  readonly read: SessionLogShape['inbox'];

  constructor(log: SessionLogShape, withSend: KeyedLock<RunId>) {
    this.withSend = withSend;
    this.log = log;
    this.read = log.inbox;
  }

  /** Append one message to the run's input in one job, as its rows decide
   *  (`sendVerdict`): a refused send and a replay write nothing. A queued
   *  row is read by the run a fiber here drives, or by its next resume,
   *  which the sender starts when the row obliges one ({@link owesResume}). */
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

  /** Whether the run's input obliges a resume (`needsWake`), read once the
   *  publisher finished; a run a fiber here drives reads its input itself,
   *  which the caller checks. Undefined only if the input could not be
   *  read. */
  owesResume(runId: RunId): Effect.Effect<boolean | undefined> {
    return Effect.gen({ self: this }, function* () {
      yield* this.log.drained;
      return needsWake(yield* this.read(runId), yield* Clock.currentTimeMillis);
    }).pipe(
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
    return Effect.map(this.log.delivery(runId, item.deliveryId), (input) => {
      const sent = sendVerdict(input, item);
      if (sent.kind !== 'queue') return { rows: [], sent };
      const row = queuedRow(item, options.hold, options.skills);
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
