/** Ordered submission to a run's durable inbox. */
import { Effect } from 'effect';

import { continuationOf } from '@agent/storage/continuation';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { describeRefusal, type RunId } from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import type { LogWriteError } from '@shared/session/sessionLog';
import type { SendVerdict } from './FollowUpReader';
import { Inbox, type InboxItem } from './Inbox';

/** What a follow-up's acceptance and its wake read of the session. */
type FollowUpServices = Inbox | RunRegistry | SessionLog | SessionViewAccess;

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

interface SubmitFollowUpOptions<E> {
  /** A user's message the run reads when its current turn ends, not at the
   *  turn's next model request. */
  readonly hold?: 'turn';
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
  /** The keys the run resumes with if the message wakes it: the sending
   *  client's (`followUp.send`'s `apiKeys`), never another run's. */
  readonly apiKeys?: Readonly<Record<string, string>>;
  /** The skills a user activated with the message (`followUp.send`'s
   *  `skills`), whose blocks its text already carries. */
  readonly skills?: readonly string[];
}

/** What a run's input rows refused a send for, as its sender is told. */
const REFUSED_SEND = {
  closed: describeRefusal({ kind: 'notResumable' }),
  stopped:
    "Its user stopped this run, and only the user's own message continues it.",
} as const satisfies Record<
  Extract<SendVerdict, { kind: 'refused' }>['reason'],
  string
>;

/**
 * The one acceptance of a message to a run: every host and tool sends
 * through here. The run's input rows decide the send in the job that
 * commits it (`sendVerdict`), so the row is durable before anything is
 * acknowledged or woken; then the run is woken if the row obliges it and
 * no fiber here drives it (`RunRegistry.wakeIfOwed`). A run reads its own
 * delayed note when it comes due while running, or at its next resume.
 *
 * A run a fiber here drives reads the row itself, at its next request or
 * turn boundary; a child that ends with it queued is resumed for it. With
 * none here, the persisted facts decide: the run's records whether it can
 * continue (a state that cannot be read cannot), and its input rows
 * whether this message is queued and wakes it.
 */
export const submitFollowUp = Effect.fn('submitFollowUp')(function* <E = never>(
  runId: RunId,
  item: InboxItem,
  options: SubmitFollowUpOptions<E>,
): Effect.fn.Return<
  SubmitFollowUpResult,
  E | DatabaseReadFailed | LogWriteError,
  FollowUpServices
> {
  const { hold, prepare, apiKeys, skills } = options;
  const inbox = yield* Inbox;
  const runs = yield* RunRegistry;
  const log = yield* SessionLog;
  const view = yield* SessionViewAccess;
  const failed = (message: string) => ({ status: 'failed', message }) as const;
  // From the checks to the row's commit, one send to a run at a time, so a
  // run's messages commit in call order; the wake runs after, so a send that
  // resumes the run does not hold later sends for the resumed turn.
  const sent = yield* Effect.gen(function* () {
    // A sender can reach a stored run before the first listing arrives.
    // The start decides whether it takes messages, even after a resume.
    const facts = yield* log.facts(runId);
    if (facts?.start?.takesFollowUps === false)
      // A fork is offered only to a run that has one (`RunView.actions`):
      // a background command or an agent CLI's turn cannot be forked.
      return failed(
        `This run ran once and takes no messages. ${
          view.run(runId)?.actions.includes('fork')
            ? 'Continue it as a fork, or start'
            : 'Start'
        } a new agent task.`,
      );
    const live = runs.get(runId);
    if (live === undefined) {
      const { failed: reason } = continuationOf(facts);
      if (reason) return failed(describeRefusal(reason));
    } else if (facts?.stop !== null && facts?.end === null) {
      // The verdict and wake for a stopping run must see its end.
      yield* live.drained;
    }
    const prepared = prepare === undefined ? {} : yield* prepare;
    const verdict = yield* inbox.send(
      runId,
      { ...item, ...prepared },
      { hold, skills },
    );
    if (verdict.kind === 'refused') return failed(REFUSED_SEND[verdict.reason]);
    // A replay was accepted before; a new row reached a running loop, or
    // waits for the run's resume.
    const reaches = verdict.kind === 'replay' || live !== undefined;
    return { status: reaches ? 'sent' : 'queued' } as const;
  }).pipe(runs.withSend(runId));
  // After the commit: a run a fiber drove a moment ago may have left
  // meanwhile.
  if (sent.status === 'failed') return sent;
  yield* runs.wakeIfOwed(runId, apiKeys);
  return sent;
});

/**
 * One run's input, as a plugin reaches it: what it sends the run (routed,
 * accepted and woken as {@link submitFollowUp} does).
 */
export interface RunInbox {
  /** Deliver `item` to the run. */
  readonly send: (
    item: InboxItem,
  ) => Effect.Effect<SubmitFollowUpResult, Error>;
}
