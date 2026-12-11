/** The display catalog from OpenAI's ChatGPT token-sharing Models endpoint. */
// Third-party imports
import { Effect, Schema } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';

// Local imports
import { isAuthFailureStatus } from '../../errors.js';
import { OPENAI_DEFAULT_ENDPOINT } from '../../providers/providerPlugins.js';
import { SubscriptionOAuthError } from '../subscriptionOAuthError.js';

const ChatgptModelSchema = Schema.Struct({
  slug: Schema.String,
  display_name: Schema.String,
  visibility: Schema.String,
  supported_in_api: Schema.optional(Schema.Boolean),
});

const ChatgptModelsSchema = Schema.Struct({
  models: Schema.Array(ChatgptModelSchema),
});

/** A model the signed-in ChatGPT account can choose on the Responses API. */
export interface ChatgptModel {
  readonly slug: string;
  readonly label: string;
}

/** Read the account catalog from the public endpoint using its inference token. */
export const requestChatgptModels = Effect.fn('chatgpt.requestModels')(
  function* (token: string) {
    const client = yield* HttpClient.HttpClient;
    const response = yield* HttpClient.withScope(client).execute(
      HttpClientRequest.get(`${OPENAI_DEFAULT_ENDPOINT}/models`).pipe(
        HttpClientRequest.bearerToken(token),
      ),
    );
    if (response.status < 200 || response.status >= 300)
      return yield* new SubscriptionOAuthError({
        message: `ChatGPT model discovery returned HTTP ${response.status}.`,
        kind: isAuthFailureStatus(response.status) ? 'expired' : 'transient',
        status: response.status,
      });
    const body = yield* Schema.decodeUnknownEffect(ChatgptModelsSchema)(
      yield* response.json,
    );
    return body.models
      .filter(
        (model) =>
          model.visibility === 'list' && model.supported_in_api !== false,
      )
      .map(({ slug, display_name }): ChatgptModel => ({
        slug,
        label: display_name,
      }));
  },
  (effect) =>
    effect.pipe(
      Effect.scoped,
      Effect.catchTags({
        HttpClientError: () =>
          Effect.fail(
            new SubscriptionOAuthError({
              message: 'Could not reach the ChatGPT model catalog.',
              kind: 'transient',
            }),
          ),
        SchemaError: () =>
          Effect.fail(
            new SubscriptionOAuthError({
              message: 'ChatGPT returned an invalid model catalog.',
              kind: 'transient',
            }),
          ),
      }),
      Effect.timeoutOrElse({
        duration: '3 seconds',
        orElse: () =>
          Effect.fail(
            new SubscriptionOAuthError({
              message: 'The ChatGPT model catalog request timed out.',
              kind: 'transient',
            }),
          ),
      }),
    ),
);
