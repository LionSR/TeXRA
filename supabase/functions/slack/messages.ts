// Third-party imports
import { Buffer } from 'node:buffer';
import { Schema } from 'effect';

// Local imports - Slack wire data
import {
  ButtonValue,
  FileId,
  SlackId as Id,
  messageTime as Timestamp,
  type Reply,
  type ThreadAddress,
} from './contract.ts';

const encoder = new TextEncoder();

/** Slack signs the body exactly as received, including form escaping. */
export async function signedBySlack(
  secret: string,
  headers: Headers,
  body: string,
  now: number,
): Promise<boolean> {
  const timestamp = headers.get('x-slack-request-timestamp');
  const signature = headers.get('x-slack-signature');
  if (
    !secret ||
    !timestamp ||
    !/^\d+$/.test(timestamp) ||
    Math.abs(now - Number(timestamp)) > 300 ||
    !signature ||
    !/^v0=[0-9a-f]{64}$/.test(signature)
  )
    return false;
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  return crypto.subtle.verify(
    'HMAC',
    key,
    Buffer.from(signature.slice(3), 'hex'),
    encoder.encode(`v0:${timestamp}:${body}`),
  );
}

const User = Schema.Struct({ id: Id, team_id: Schema.optional(Id) });
const Event = Schema.Struct({
  api_app_id: Id,
  team_id: Id,
  event_id: Schema.String.check(Schema.isPattern(/^Ev[a-zA-Z0-9]+$/)),
  type: Schema.Literal('event_callback'),
  event: Schema.Struct({
    type: Schema.Literals(['message', 'app_mention']),
    user: Id,
    channel: Id,
    channel_type: Schema.optional(Schema.String),
    user_team: Schema.optional(Id),
    ts: Timestamp,
    thread_ts: Schema.optional(Timestamp),
    text: Schema.String.check(Schema.isMaxLength(40000)),
    bot_id: Schema.optional(Schema.Never),
    subtype: Schema.optional(Schema.Literal('file_share')),
    files: Schema.optional(Schema.Array(Schema.Struct({ id: FileId }))),
  }),
});
const Click = Schema.Struct({
  api_app_id: Id,
  type: Schema.Literal('block_actions'),
  team: Schema.Struct({ id: Id }),
  user: User,
  channel: Schema.Struct({ id: Id }),
  container: Schema.Struct({ thread_ts: Schema.optional(Timestamp) }),
  message: Schema.Struct({ thread_ts: Schema.optional(Timestamp) }),
  actions: Schema.Tuple([
    Schema.Struct({
      type: Schema.Literal('button'),
      action_id: Schema.String.check(Schema.isPattern(/^texra\.\d+$/)),
      action_ts: Timestamp,
      value: ButtonValue,
    }),
  ]),
});

/** Only the fields the mailbox carries. Clicks identify a choice that
 * the computer matches against the still pending request in this thread. */
export function slackEvent(input: unknown, app: string) {
  if (Schema.is(Click)(input) && input.api_app_id === app) {
    const {
      user,
      team,
      channel,
      actions: [action],
    } = input;
    const thread = input.container.thread_ts ?? input.message.thread_ts;
    if (
      !thread ||
      (user.team_id && user.team_id !== team.id) ||
      (input.message.thread_ts && input.message.thread_ts !== thread)
    )
      return null;
    return {
      team: team.id,
      user: user.id,
      id: `button:${user.id}:${action.action_ts}`,
      channel: channel.id,
      thread,
      body: { action: action.value },
    };
  }
  if (!Schema.is(Event)(input) || input.api_app_id !== app) return null;
  const { team_id: team, event_id: id, event } = input;
  if (event.user_team && event.user_team !== team) return null;
  const channel = /^[CG]/.test(event.channel);
  const threadReply = event.type === 'message' && channel;
  if (threadReply) {
    // The mailbox accepts a reply only after this owner mentioned the
    // bot in this thread. Discard ordinary channel posts before any RPC.
    if (
      (event.channel_type !== 'channel' && event.channel_type !== 'group') ||
      !event.thread_ts ||
      event.thread_ts === event.ts
    )
      return null;
  } else if (
    event.type === 'message'
      ? event.channel_type !== 'im' || !event.channel.startsWith('D')
      : !channel
  )
    return null;
  return {
    team,
    user: event.user,
    id,
    channel: event.channel,
    thread: event.thread_ts ?? event.ts,
    // Slack appends an attribution to member posts made through an app.
    // Keep ordinary mentions in the request and discard only that footer.
    body: {
      ts: event.ts,
      ...(threadReply && { threadReply }),
      ...(event.files?.length && { files: event.files.map((file) => file.id) }),
      text: event.text
        .replace(/(?:^|\s)\*Sent using\*\s+<@[A-Z0-9]+(?:\|[^>]+)?>\s*$/u, '')
        .trimEnd(),
    },
  };
}

/** Let Slack render the model's Markdown. Reviews keep the exact text that
 * the member approves. Slack caps Markdown at 12,000 characters per post. */
export function slackReply(
  target: typeof ThreadAddress.Type,
  { text, buttons }: Pick<typeof Reply.Type, 'text' | 'buttons'>,
) {
  const address = {
    channel: target.channel,
    thread_ts: target.thread,
    unfurl_links: false,
    unfurl_media: false,
  };
  if (!buttons?.length && text.length <= 12000)
    return { ...address, markdown_text: text };
  const blocks =
    text.length <= 12000 &&
    buttons?.some(({ value }) => value.startsWith('open:'))
      ? [{ type: 'markdown' as const, text }]
      : (text.match(/[\s\S]{1,2900}/gu) ?? []).map((part) => ({
          type: 'section' as const,
          text: { type: 'plain_text' as const, text: part, emoji: false },
        }));
  const actions = buttons?.length
    ? [
        {
          type: 'actions' as const,
          elements: buttons.map(({ label, value }, i) => ({
            type: 'button' as const,
            text: { type: 'plain_text' as const, text: label, emoji: false },
            action_id: `texra.${i}`,
            value,
          })),
        },
      ]
    : [];
  return {
    ...address,
    text,
    mrkdwn: false,
    parse: 'none' as const,
    blocks: [...blocks, ...actions],
  };
}
