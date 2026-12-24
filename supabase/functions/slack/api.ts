// Third-party imports
import { Buffer } from 'node:buffer';
import { WebClient, LogLevel } from '@slack/web-api';
import { Schema } from 'effect';

// Local imports - common Slack messages
import {
  ImageType,
  SlackId,
  ThreadAddress,
  ThreadLink,
  type Reply,
  type SlackOutput,
} from './contract.ts';
import { slackReply } from './messages.ts';

const Authorization = Schema.Struct({
  access_token: Schema.NonEmptyString,
  bot_user_id: SlackId,
  team: Schema.Struct({
    id: SlackId,
    name: Schema.NonEmptyString,
  }),
  authed_user: Schema.Struct({
    id: SlackId,
    access_token: Schema.NonEmptyString,
  }),
  app_id: SlackId,
});
// The inbox owns bot retries. A sign-in or upload must never be replayed
// by the SDK, and Slack's temporary upload URL needs no authorization.
const slack = (token?: string) =>
  new WebClient(token, {
    logLevel: LogLevel.ERROR,
    timeout: 15000,
    retryConfig: { retries: 0 },
    rejectRateLimitedCalls: true,
    fetch: (url, init) => {
      const { origin } = new URL(url);
      const headers = new Headers(init?.headers);
      if (origin === 'https://files.slack.com') headers.delete('authorization');
      else if (origin !== 'https://slack.com')
        throw new Error('Invalid Slack endpoint');
      return fetch(url, { ...init, headers, redirect: 'error' });
    },
  });

const Account = Schema.Struct({
  user: Schema.NonEmptyString,
  user_id: SlackId,
  team_id: SlackId,
});

/** Slack MCP returns file IDs in message history. The Web API supplies the
 * actual attachment. Remote files can point at arbitrary hosts, so the
 * member token goes only to Slack's own private file endpoint. */
export async function downloadImage(
  token: string,
  channel: string | null,
  id: string,
): Promise<typeof SlackOutput.Type> {
  const unavailable = {
    error: true,
    text: 'I could not open this Slack attachment. Share the image here as PNG, JPEG, WebP or GIF (up to 8 MB).',
  };
  try {
    const { file } = await slack(token).files.info({ file: id });
    if (
      !file ||
      file.id !== id ||
      file.is_external ||
      !file.url_private ||
      !Schema.is(ImageType)(file.mimetype) ||
      !file.size ||
      file.size > 8 * 1024 * 1024
    )
      return unavailable;
    if (
      channel &&
      !channel.startsWith('D') &&
      !file.channels?.includes(channel) &&
      !file.groups?.includes(channel) &&
      !file.shares?.public?.[channel]?.length &&
      !file.shares?.private?.[channel]?.length
    )
      return unavailable;
    const url = new URL(file.url_private);
    if (
      url.origin !== 'https://files.slack.com' ||
      !url.pathname.startsWith('/files-pri/')
    )
      return unavailable;
    const response = await fetch(url, {
      headers: { authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (
      !response.ok ||
      response.headers.get('content-type')?.split(';')[0] !== file.mimetype
    )
      return unavailable;
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== file.size) return unavailable;
    return {
      text: `Slack image ${id}`,
      error: false,
      image: {
        mimeType: file.mimetype,
        base64: Buffer.from(bytes).toString('base64'),
      },
    };
  } catch (error) {
    console.warn(
      'Slack attachment unavailable',
      error instanceof Error ? error.name : 'unknown',
    );
    return unavailable;
  }
}

/** The name helps identify the project, even when its folder has a different name. */
export async function channelName(token: string, channel: string) {
  if (channel.startsWith('D')) return;
  const info = await slack(token).conversations.info({ channel });
  return info.channel?.name;
}

/** Use Slack's permalink so workspace names and URL formats need no guessing. */
export async function permalink(
  token: string,
  address: typeof ThreadAddress.Type,
) {
  const { permalink } = await slack(token).chat.getPermalink({
    channel: address.channel,
    message_ts: address.thread,
  });
  return Schema.decodeUnknownSync(ThreadLink)(permalink);
}

/** Exchange the grant in the relay and identify the actual member under
 * the user token. Never trust a label or user ID from the desktop. */
export async function exchange(
  code: string,
  redirect: string,
  clientId: string,
  secret: string,
  appId: string,
) {
  const auth = await slack().oauth.v2.access({
    code,
    redirect_uri: redirect,
    client_id: clientId,
    client_secret: secret,
  });
  if (!Schema.is(Authorization)(auth) || auth.app_id !== appId)
    throw new Error('Invalid Slack installation');
  const identity = await slack(auth.authed_user.access_token).auth.test();
  if (
    !Schema.is(Account)(identity) ||
    identity.user_id !== auth.authed_user.id ||
    identity.team_id !== auth.team.id
  )
    throw new Error('Slack account mismatch');
  return { ...auth, member: identity.user };
}

export const Target = Schema.Struct({
  ...ThreadAddress.fields,
  token: Schema.NonEmptyString,
});

/** Slack clears the indicator when the bot replies or the status expires. */
export async function showWorking(target: typeof Target.Type) {
  await slack(target.token).assistant.threads.setStatus({
    channel_id: target.channel,
    thread_ts: target.thread,
    status: 'is working…',
  });
}

/** Send a reply to the conversation that Slack identified. */
export async function postMessage(
  target: typeof Target.Type,
  reply: Pick<typeof Reply.Type, 'text' | 'buttons'>,
) {
  await slack(target.token).chat.postMessage(slackReply(target, reply));
}

/** Only Slack's upload service gets the bytes. It never gets the bot token. */
export async function uploadFile(
  target: typeof Target.Type,
  filename: string,
  bytes: ArrayBuffer,
) {
  await slack(target.token).filesUploadV2({
    channel_id: target.channel,
    thread_ts: target.thread,
    filename,
    title: filename,
    file: Buffer.from(bytes),
  });
}
