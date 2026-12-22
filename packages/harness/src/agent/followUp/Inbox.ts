/**
 * The inbox commits each run's messages in order. The session decides
 * when a recipient needs a reader.
 */
// Third-party imports
import { Context, Effect } from 'effect';

// Local imports
import type { LiveRun } from '@agent/runtime/runs';
import { continuationOf } from '@agent/storage/continuation';
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  describeRejection,
  followUpKind,
  type ChildRunDelivery,
  type CommitOrdinal,
  type FollowUpSender,
  type RunId,
  type StoredMedia,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { DraftBlob } from '@shared/session/historyTurns';
import {
  takesMessages,
  type DeliveryState,
  type RunRows,
} from '@shared/session/runRowsShape';
import { Rejected, type RuntimeCommand } from '@shared/session/runtimeRequest';
import type { QueuedFollowUp } from '@shared/session/runRows';
import type { RunInputDraft } from '@shared/session/runState';
import { consumedRow } from '@shared/session/runFacts';
import type {
  LogWriteError,
  SessionLogShape,
} from '@shared/session/sessionLog';
import { wakeNotes, type WakeNote } from './followUpMessages';

const CLOSED = describeRejection({ kind: 'missing', record: 'run' });

/** The most scheduled turns one conversation can have pending. */
export const MAX_PENDING_WAKES = 20;

/** One message a producer sends: a text, with what surfaces show instead
 *  (`displayText`) and a user's media (e.g. pasted images) with its blobs
 *  (`attachedMedia`); or a child's delivery to its parent, whose facts its
 *  row keeps typed. */
type InboxItem = (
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
 * started that the run refused is told by the resume itself. An accepted
 * message carries the id a removal names and its commit, unless it was a
 * repeat.
 */
type SubmitFollowUpResult =
  | {
      status: 'sent' | 'queued';
      followUpId?: string;
      cursor?: CommitOrdinal;
    }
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

/** Credentials travel only with the task that accepted the message. */
export interface MessageKeys {
  readonly createdAt: CommitOrdinal;
  readonly values: Readonly<Record<string, string>>;
}

/** Accept messages in the session log and notify the session after commit. */
export function runMessages(
  log: SessionLogShape,
  held: (runId: RunId) => LiveRun | undefined,
  wake: (runId: RunId, keys?: MessageKeys) => void,
) {
  const sends = new Map<RunId, PerKeyLane>();

  /** Accept a message in submission order, including any slow attachment
   *  reads. The session owns the wake once the message has committed. */
  function submit<E = never, R = never>(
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
      const submitted = log.now();
      return Effect.gen(function* () {
        const view = yield* SessionViewAccess;
        const { target } = options;
        if (target && target.historyId !== view.reader.historyId)
          return failed(CLOSED);
        const through = log.now();
        const facts = yield* log.facts(runId);
        if (
          !facts?.start ||
          facts.start.commit > submitted ||
          (target && target.createdAt !== facts.start.commit)
        )
          return failed(CLOSED);
        if (!takesMessages(facts.start)) {
          return failed(
            `This run ran once and takes no messages. ${
              view.run(runId)?.actions.includes('fork')
                ? 'Continue it as a fork, or start'
                : 'Start'
            } a new agent task.`,
          );
        }
        const live = held(runId);
        if (!live) {
          const { failed: reason } = continuationOf(facts);
          if (reason) return failed(describeRejection(reason));
        } else if (live.stopping && facts.stop !== null && facts.end === null) {
          // A message arriving during a stop must see the committed end.
          yield* live.drained;
        }
        const { prepare, holdUntil, skills, apiKeys } = options;
        const keys =
          item.from.kind === 'user'
            ? { createdAt: facts.start.commit, values: apiKeys ?? {} }
            : undefined;
        // A send may wait for another send or an attachment. Only a run
        // that already existed at submission can be the sender.
        let { from } = item;
        // A host-delivered report can name a run from a different
        // project. A matching local id would link to the wrong task.
        if (from.kind === 'run' && !from.elsewhere && !('delivery' in item)) {
          const sender = view.record(from.runId)?.start;
          from = {
            ...from,
            uid: sender && sender.commit <= submitted ? sender.uid : undefined,
          };
        }
        const prepared = prepare === undefined ? {} : yield* prepare;
        const message = queueMessage(
          log,
          runId,
          { ...item, ...prepared, from },
          { holdUntil, skills, through, facts },
        );
        const commit = log.transact((append) =>
          Effect.gen(function* () {
            const [row] = yield* message;
            if (!row) return;
            const [{ commit: cursor }] = yield* append([row]);
            return { followUpId: row.followUpId, cursor };
          }),
        );
        return yield* commit.pipe(
          Effect.map((queued) => {
            // The holder may have left during preparation. Schedule the wake
            // before releasing the sender, without waiting for the new run.
            wake(runId, keys);
            return {
              status: queued && !live ? 'queued' : 'sent',
              ...queued,
            } as const;
          }),
          Effect.catchTag('Rejected', ({ reason }) =>
            Effect.succeed(failed(reason)),
          ),
          Effect.uninterruptible,
        );
      }).pipe(withPerKeyLane(sends, runId));
    });
  }

  /** Drop the run's queued message `id`, unread, when `accepts` takes it.
   *  Answers the message, or null when no such message is waiting. */
  function remove(
    runId: RunId,
    id: string,
    accepts: (message: QueuedFollowUp) => boolean,
  ): Effect.Effect<QueuedFollowUp | null, LogWriteError | DatabaseReadFailed> {
    return log.transact((append) =>
      Effect.gen(function* () {
        const message = (yield* log.inbox(runId)).followUps.find(
          (pending) => pending.followUpId === id && accepts(pending),
        );
        if (message === undefined) return null;
        yield* append([consumedRow(runId, id, 'dropped')]);
        return message;
      }),
    );
  }

  return { submit, remove };
}

/** Decide one send inside the transaction that will write it. A child
 *  report uses its end transaction. Ordinary messages use their own. */
export const queueMessage = Effect.fnUntraced(function* (
  log: SessionLogShape,
  runId: RunId,
  item: InboxItem,
  accepted?: Pick<UserMessage, 'holdUntil' | 'skills'> & {
    readonly through: CommitOrdinal;
    readonly facts: RunRows;
  },
): Effect.fn.Return<
  readonly Extract<RunInputDraft, { readonly type: 'followup.queued' }>[],
  Rejected | DatabaseReadFailed
> {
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
  if (!input?.start || input.inputClosed || !takesMessages(input.start))
    return yield* new Rejected({ reason: CLOSED });
  if (input.delivered) return [];
  // A child report may wait for an explicit resume. A wake or a message
  // from another run must not add work after the user stopped this run.
  const kind = followUpKind(item);
  if (input.pausedAt !== null && (kind === 'note' || kind === 'message'))
    return yield* new Rejected({
      reason:
        "Its user stopped this run, and only the user's own message continues it.",
    });
  if (kind === 'note') {
    // A background script and its parent share the queue. Either may
    // have taken the last place while this send waited for its turn.
    const pending = wakeNotes((yield* log.inbox(runId)).followUps).length;
    if (pending >= MAX_PENDING_WAKES)
      return yield* new Rejected({
        reason: `This run already has ${pending} wakes pending. Cancel one first. Use \`list\` to see them.`,
      });
  }
  const { holdUntil, skills } = accepted ?? {};
  const row = {
    type: 'followup.queued',
    aggregateId: runId,
    followUpId: deliveryId ?? crypto.randomUUID(),
    holdUntil,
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

/** The rows that drop `notes` from `runId`'s queue unread, which a stop of
 *  the run commits for every note it has pending. */
export const cancelWakeRows = (runId: RunId, notes: readonly WakeNote[]) =>
  notes.map(({ id }) => consumedRow(runId, id, 'dropped'));

/** Every run in the session receives messages through the same inbox. */
export class Inbox extends Context.Service<
  Inbox,
  ReturnType<typeof runMessages> & {
    /** A run's end committed input for these recipients. */
    readonly delivered: (
      runId: RunId | undefined,
      recipients: readonly RunId[],
    ) => void;
  }
>()('@texra-ai/worldline/session/Inbox') {}
