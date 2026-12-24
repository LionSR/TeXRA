// Third-party imports
import { Effect, Schema } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';

// Local imports - TeXRA Cloud
import { CLOUD_FUNCTIONS } from '@texra/cloud';
import {
  Delivery,
  Mailbox,
  SlackOutput,
  ThreadLink,
  type ThreadAddress,
  type SlackButton,
  type Pair,
  type Read,
  type Reply,
  type PersonalRequest,
} from '@cloud/slack';

/** The Slack app, its OAuth client secret and bot tokens live at this function.
 * The computer presents only its own random mailbox credential. */
export const SLACK_RELAY = `${CLOUD_FUNCTIONS}/slack`;

/** Longest text Slack accepts in one message, kept under the 40000 hard cap.
 * A message past it is truncated or replaced with a link to open the app. */
export const SLACK_MESSAGE_LIMIT = 35000;

/** Safe to display. Transport errors can hold the credential and message. */
export class SlackFailed extends Schema.TaggedError<SlackFailed>()(
  'SlackFailed',
  {
    message: Schema.String,
    status: Schema.optional(Schema.Int),
  },
) {}

type Post =
  | ({ readonly path: 'pair' } & typeof Pair.Type)
  | ({ readonly path: 'next' } & typeof Read.Type)
  | ({ readonly path: 'reply' } & typeof Reply.Type)
  | ({ readonly path: 'personal' } & typeof PersonalRequest.Type)
  | ({ readonly path: 'permalink' } & typeof ThreadAddress.Type)
  | { readonly path: 'disconnect' }
  | {
      readonly path: 'file';
      readonly id: string;
      readonly name: string;
      readonly bytes: Uint8Array;
    };

/** One authenticated request, including the response body, per scope. The
 * next request may be held open until the private broadcast arrives. */
export const slackRelay = (secret: string) => {
  const post = Effect.fn('slack.post')(
    function* <T>(payload: Post, schema: Schema.Codec<T, unknown>) {
      const client = yield* HttpClient.HttpClient;
      const url = `${SLACK_RELAY}/${payload.path}`;
      const base = HttpClientRequest.post(url).pipe(
        HttpClientRequest.bearerToken(secret),
      );
      const request =
        payload.path === 'file'
          ? base.pipe(
              HttpClientRequest.setHeaders({
                'X-TeXRA-Event': payload.id,
                'X-TeXRA-File': encodeURIComponent(payload.name),
              }),
              HttpClientRequest.bodyUint8Array(payload.bytes),
            )
          : yield* HttpClientRequest.bodyJson(base, payload).pipe(
              Effect.mapError(
                () =>
                  new SlackFailed({
                    message: 'Could not encode the Slack request.',
                  }),
              ),
            );
      const unavailable = () =>
        new SlackFailed({ message: 'Could not reach the TeXRA Slack relay.' });
      const response = yield* HttpClient.withScope(client)
        .execute(request)
        .pipe(Effect.mapError(unavailable));
      const { status } = response;
      if (status < 200 || status >= 300)
        return yield* new SlackFailed({
          status,
          message:
            status === 401
              ? payload.path === 'pair'
                ? 'This Slack sign-in expired or belongs to a different account. Try again.'
                : 'Slack was disconnected. Connect again in Settings.'
              : status === 410
                ? 'The Slack reply window has closed.'
                : `The TeXRA Slack relay returned HTTP ${status}.`,
        });
      const data =
        status === 204
          ? undefined
          : yield* response.json.pipe(Effect.mapError(unavailable));
      return yield* Schema.decodeUnknownEffect(schema)(data).pipe(
        Effect.mapError(
          () =>
            new SlackFailed({
              message: 'Unexpected reply from the TeXRA Slack relay.',
            }),
        ),
      );
    },
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: '65 seconds',
      orElse: () =>
        Effect.fail(
          new SlackFailed({
            message: 'The TeXRA Slack relay did not respond in time.',
          }),
        ),
    }),
  );

  return {
    pair: (code: string, verifier: string) =>
      post({ path: 'pair', code, verifier }, Mailbox),
    personal: (payload: typeof PersonalRequest.Type) =>
      post({ path: 'personal', ...payload }, SlackOutput),
    permalink: (channel: string, thread: string) =>
      post(
        { path: 'permalink', channel, thread },
        Schema.Struct({ url: ThreadLink }),
      ),
    disconnect: post({ path: 'disconnect' }, Schema.Undefined),
    next: (ack: string | null) => post({ path: 'next', ack }, Delivery),
    reply: (id: string, text: string, buttons?: readonly SlackButton[]) =>
      post({ path: 'reply', id, text, buttons }, Schema.Undefined),
    file: (id: string, name: string, bytes: Uint8Array) =>
      post({ path: 'file', id, name, bytes }, Schema.Undefined),
  };
};
export type SlackRelay = ReturnType<typeof slackRelay>;
