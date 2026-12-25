// Third-party imports
import { Cause, Effect, Schema } from 'effect';
import { McpClient, McpProtocol } from 'effect/ai';
import { FetchHttpClient } from 'effect/http';

// Local imports - common Slack messages
import { messageTime, type PersonalRequest } from './contract.ts';

export const Grant = Schema.Struct({
  token: Schema.NonEmptyString,
  channel: Schema.NullOr(Schema.NonEmptyString),
  thread: Schema.NullOr(messageTime),
});

const names = {
  search: 'slack_search_public_and_private',
  people: 'slack_search_users',
  channels: 'slack_search_channels',
  history: 'slack_read_channel',
  thread: 'slack_read_thread',
  send: 'slack_send_message',
} as const;

/** A public or private channel can only read its own history. Slack DMs with
 * the owner and local Bot tasks may use the owner's full grant. */
export function personalCall(
  grant: typeof Grant.Type,
  request: Exclude<
    typeof PersonalRequest.fields.request.Type,
    { action: 'image' }
  >,
) {
  const { channel, thread } = grant;
  const shared = channel && !channel.startsWith('D');
  if (request.action === 'read') {
    const target = request.channel === 'current' ? channel : request.channel;
    const timestamp = request.thread === 'current' ? thread : request.thread;
    if (
      !target ||
      (shared && target !== channel) ||
      (request.thread === 'current' && (!timestamp || target !== channel))
    )
      return;
    return {
      name: timestamp ? names.thread : names.history,
      args: {
        channel_id: target,
        ...(timestamp ? { message_ts: timestamp } : {}),
        ...(request.latest ? { latest: request.latest } : {}),
        limit: request.limit ?? 30,
        ...(request.cursor ? { cursor: request.cursor } : {}),
      },
    };
  }
  if (shared) return;
  if (request.action === 'send') {
    return {
      name: names.send,
      args: {
        channel_id: request.channel,
        message: request.message,
        ...(request.thread ? { thread_ts: request.thread } : {}),
      },
    };
  }
  return {
    name: names[request.action],
    args: {
      query: request.query,
      limit: 15,
      ...(request.cursor ? { cursor: request.cursor } : {}),
    },
  };
}

/** Use the same MCP client as the desktop tool catalog. Slack runs the
 * searches and sends the message with the member's own identity. */
export async function callSlack(
  grant: typeof Grant.Type,
  call: NonNullable<ReturnType<typeof personalCall>>,
) {
  const operation = Effect.gen(function* () {
    const transport = yield* McpClient.http({
      url: 'https://mcp.slack.com/mcp',
      protocol: McpProtocol.v2025_06_18,
      headers: { authorization: `Bearer ${grant.token}` },
    });
    const client = yield* McpClient.make({
      name: 'TeXRA',
      version: '1.0',
      timeout: '8 seconds',
    }).pipe(Effect.provideService(McpClient.Transport, transport));
    const tool = (yield* client.listTools()).find(
      (item) => item.name === call.name,
    );
    if (!tool)
      return {
        error: true,
        text: 'Slack has not enabled ' + call.name + ' for this account.',
      };
    const result = yield* client.callTool(
      { tool, arguments: call.args },
      { timeout: '15 seconds' },
    );
    const output =
      result.content
        .flatMap((item) => (item.type === 'text' ? [item.text] : []))
        .join('\n') || JSON.stringify(result.structuredContent ?? {});
    return {
      error: result.isError === true,
      text:
        output.length > 35000
          ? // Never half a character: a model API can refuse the request.
            output.slice(0, 35000).replace(/[\uD800-\uDBFF]$/, '') +
            '\n[Result truncated. Narrow your request.]'
          : output,
    };
  }).pipe(
    Effect.scoped,
    Effect.provide(FetchHttpClient.layer),
    Effect.catch((error) => {
      const reason = Cause.isTimeoutError(error) ? undefined : error.reason;
      const label =
        reason === undefined
          ? error._tag
          : reason._tag === 'HttpError'
            ? 'HTTP ' + reason.status
            : reason._tag === 'UnsupportedError'
              ? reason.description
              : reason._tag;
      console.error('Slack MCP failed', call.name, label);
      return Effect.succeed({
        error: true,
        text:
          call.name === names.send
            ? 'Delivery was not confirmed. Check Slack before trying again.'
            : 'Slack MCP could not complete this request (' + label + ').',
      });
    }),
  );
  return await Effect.runPromise(operation);
}
