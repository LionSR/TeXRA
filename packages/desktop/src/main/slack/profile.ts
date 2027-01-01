// Third-party imports
import { Effect, PubSub, Result, Schema, Stream } from 'effect';

// Local imports - machine state
import {
  GlobalValues,
  Secrets,
  type CurrentValues,
  type ValueFamily,
} from '@texra-ai/worldline/plugins';
import type { Session } from '@texra-ai/worldline';
import { entryAgent } from '@texra/agent/entryAgent';
import {
  SelectedRunSchema,
  decodingDefault,
  isPlainAgentIdentity,
  selectedRunOf,
  topRuns,
  transcriptOf,
  type SessionView,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { Mailbox, type SlackInput } from '@cloud/slack';
import { SlackFailed, slackRelay } from './relay.js';

export type SlackProfile = typeof Mailbox.Type;
/** One connection per storage root, shared by the desktop and its windows. */
export const SLACK: ValueFamily<SlackProfile> = Object.freeze({
  name: 'slack',
  schema: Mailbox,
});
export const slackSecretKey = (id: string) => `slack.${id}`;
/** A Slack channel id beginning with `D` is a direct message. */
export const isDirectChannel = (channel: string) => channel.startsWith('D');

/** Where a Slack message or thread is, as a task names its source. */
export const slackPlace = (channel: string, name: string | undefined) =>
  isDirectChannel(channel) ? 'DM' : name ? `#${name}` : 'channel';

const Thread = Schema.Struct({
  channel: Schema.NonEmptyString,
  channelName: Schema.optional(Schema.NonEmptyString),
  run: SelectedRunSchema,
  // The latest address stays available after sending the reply.
  event: Schema.NonEmptyString,
  // Pending deliveries and the question cards each has already shown.
  replies: decodingDefault(
    Schema.Record(Schema.NonEmptyString, Schema.Array(Schema.NonEmptyString)),
    {},
  ),
});
export type SlackThread = typeof Thread.Type;
export const THREADS: ValueFamily<SlackThread> = Object.freeze({
  name: 'slack-threads',
  schema: Thread,
});

export const SLACK_SERVICE = 'Slack';

/** The connected account now and after each change, including removal. */
export const slackProfiles = (values: CurrentValues) =>
  values
    .changes(SLACK, ['profile'])
    .pipe(Stream.mapEffect(() => values.get(SLACK, 'profile')));

/** Each connected account owns just its own conversation bindings. */
export const slackThreads = Effect.fn('slack.threads')(function* (
  values: CurrentValues,
  profile: SlackProfile,
) {
  return (yield* values.list(THREADS)).filter(({ key }) =>
    key.startsWith(profile.id + ':'),
  );
});

/** The sidebar and private messages continue one conversation. Prefer the
 * connected DM. Before the first DM, use the original local conversation.
 * Opening a channel, a fork or a new task never replaces it. */
export const botHome = Effect.fn('desktop.botHome')(function* (
  session: Session,
) {
  const values = yield* GlobalValues;
  const profile = yield* values.get(SLACK, 'profile');
  const threads = profile ? yield* slackThreads(values, profile) : [];
  const view = session.view.current();
  const linked = new Map(
    threads
      .filter(({ value }) => selectedRunOf(view, value.run))
      .map((entry) => [entry.value.run.runId, entry]),
  );
  const direct = [...linked.values()]
    .filter(({ value }) => isDirectChannel(value.channel))
    .toSorted((a, b) => b.value.run.createdAt - a.value.run.createdAt)[0];
  if (direct)
    return { run: selectedRunOf(view, direct.value.run), binding: direct };
  const label = entryAgent().label;
  const local = topRuns(view.listing)
    .filter(
      (run) =>
        !linked.has(run.id) &&
        !run.messageSource &&
        run.label === label &&
        isPlainAgentIdentity(run.identity) &&
        !run.program &&
        !run.launch &&
        !run.forkedFrom,
    )
    .toSorted((a, b) => a.createdAt - b.createdAt)[0];
  return { run: local, binding: undefined };
});

/** Only this delivery may supply a Slack reply. The next
 * message from a person ends that window, even if the run never went idle
 * between them. Messages from the agent's helpers belong to the same turn. */
export function slackTurn(
  view: SessionView,
  thread: SlackThread,
  event?: string,
) {
  const rows = transcriptOf(view, thread.run.runId)?.rows;
  if (!rows) return;
  const start = rows.findLastIndex(
    (row) =>
      row.kind === 'user' &&
      !row.sender &&
      (event === undefined || row.source?.deliveryId === event),
  );
  const first = rows[start];
  if (first?.kind !== 'user' || first.source?.service !== SLACK_SERVICE) return;
  const id = first.source.deliveryId;
  // Without a named delivery, only one whose answer is still due counts.
  if (!id || (event === undefined && !thread.replies[id])) return;
  let text: string | undefined;
  const edits = new Set<string>();
  for (const row of rows.slice(start + 1)) {
    if (row.kind === 'user' && !row.sender)
      return { event: id, text, continued: true, edits };
    if (row.kind === 'assistant' && !row.streaming) text = row.text.full;
    if (row.kind === 'tool') {
      const result = row.log.result;
      if (result?.status === 'executed' && !result.reusedFrom)
        for (const edit of result.edits ?? []) edits.add(edit.path);
    }
  }
  return { event: id, text, continued: false, edits };
}

const sameSelection = Schema.toEquivalence(SelectedRunSchema);

/** A reused run id must never open or inherit a different Slack conversation. */
export const findSlackThread = Effect.fn('slack.findThread')(function* (
  profile: SlackProfile,
  selection: typeof SelectedRunSchema.Type,
) {
  return (yield* slackThreads(yield* GlobalValues, profile)).find(
    ({ value: { run } }) => sameSelection(run, selection),
  );
});

/** What Bot's `slack` tool does, for the member who connected this desktop. */
export function createBotSlack(opened: PubSub.PubSub<void>) {
  // The relay checks the signed receipt independently before reading the requested channel.
  const call = Effect.fn('desktop.useSlack')(function* (
    caller: RunView,
    view: SessionView,
    request: typeof SlackInput.Type,
  ) {
    const values = yield* GlobalValues;
    const account = yield* values.get(SLACK, 'profile');
    if (!account?.member || !view.historyId)
      return yield* new SlackFailed({
        message: 'Enable personal access in TeXRA Desktop → Settings → Slack.',
      });
    const conversation = yield* findSlackThread(account, {
      historyId: view.historyId,
      runId: caller.id,
      createdAt: caller.createdAt,
    });
    if (!conversation && caller.messageSource?.service === SLACK_SERVICE)
      return yield* new SlackFailed({
        message: 'This Slack conversation is no longer connected.',
      });
    const thread = conversation?.value;
    if (
      thread &&
      !isDirectChannel(thread.channel) &&
      request.action !== 'read' &&
      request.action !== 'image'
    )
      return yield* new SlackFailed({
        message: 'Use a DM or open Bot for private requests.',
      });
    const secret = yield* (yield* Secrets).get(slackSecretKey(account.id));
    if (!secret)
      return yield* new SlackFailed({
        message: 'Reconnect Slack in Settings.',
      });
    // A message goes out as the account this call was checked for.
    if (request.action === 'send') {
      const current = yield* values.get(SLACK, 'profile');
      if (current?.id !== account.id || current.member !== account.member)
        return yield* new SlackFailed({
          message: 'The Slack account changed. The message was not sent.',
        });
    }
    const needsAddress =
      request.action === 'read' &&
      (request.channel === 'current' || request.thread === 'current');
    return yield* slackRelay(secret).personal({
      event:
        thread && (needsAddress || !isDirectChannel(thread.channel))
          ? (slackTurn(view, thread)?.event ?? thread.event)
          : null,
      request,
    });
  });
  return {
    call,
    opened: Stream.fromPubSub(opened),
    newThread: PubSub.publish(opened, undefined),
  };
}

/** A slow browser or confirmation dialog cannot change a different connection.
 *  Uninterruptible: a window that closes during a disconnect must not leave
 *  the credential and threads of a profile already gone. */
export const changeSlack = Effect.fn('slack.change')(function* (
  before: SlackProfile | undefined,
  after: SlackProfile | undefined,
) {
  const values = yield* GlobalValues;
  yield* values.modify(SLACK, ['profile'], ({ profile }) => {
    if (profile?.id !== before?.id || profile?.member !== before?.member)
      return Result.fail(
        new SlackFailed({
          message:
            'Your Slack connection changed in another window. Try again.',
        }),
      );
    return Result.succeed([undefined, { profile: after }] as const);
  });
  if (before && !after) {
    const keys = (yield* slackThreads(values, before)).map(({ key }) => key);
    if (keys.length)
      yield* values.modify(THREADS, keys, () =>
        Result.succeed([
          undefined,
          Object.fromEntries(keys.map((key) => [key, undefined])),
        ] as const),
      );
    // Last: a keychain can refuse, and nothing deletes the threads later.
    yield* (yield* Secrets).delete(slackSecretKey(before.id));
  }
}, Effect.uninterruptible);
