/**
 * Effect-native POSTs against OAuth endpoints, shared by the token grants
 * (`formTokenClient.ts`) and the device-code flows.
 *
 * One request is one fiber: headers and body are read under one
 * `Effect.timeoutOrElse`, and fiber interruption reaches `fetch` and the body
 * stream through the request scope owned by `HttpClient.withScope`.
 * Expected transport failures are yieldable tagged errors carrying the
 * user-facing message; the flows above pass them up unchanged and the hosts
 * render `message` at their run edge.
 */
// Third-party imports
import { Effect, Option, Schema } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';

// Local imports
import { isRetryableStatus, toErrorMessage } from '../errors.js';
import { absentWhenInvalid } from './jwtDecode.js';
import { SubscriptionOAuthErrorKindSchema } from './subscriptionOAuthError.js';

/**
 * The endpoint could not be reached, or did not answer (headers and body)
 * within the timeout.
 */
export class OAuthNetworkError extends Schema.TaggedError<OAuthNetworkError>()(
  'OAuthNetworkError',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** The endpoint answered with a non-2xx status the flow does not recover from. */
export class OAuthHttpError extends Schema.TaggedError<OAuthHttpError>()(
  'OAuthHttpError',
  {
    message: Schema.String,
    status: Schema.Number,
    kind: SubscriptionOAuthErrorKindSchema,
  },
) {}

/** A 2xx body that did not match the expected schema. */
export class OAuthUnexpectedResponse extends Schema.TaggedError<OAuthUnexpectedResponse>()(
  'OAuthUnexpectedResponse',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** Every failure one OAuth request can raise. */
export type OAuthRequestError =
  | OAuthNetworkError
  | OAuthHttpError
  | OAuthUnexpectedResponse;

/** Whether repeating the same request can succeed: the endpoint was not
 *  reached, or answered with a retryable status. */
export const isTransientOAuthError = (error: OAuthRequestError): boolean =>
  error._tag === 'OAuthNetworkError' ||
  (error._tag === 'OAuthHttpError' && isRetryableStatus(error.status));

/**
 * The error codes that end a session at any status: the endpoint refused its
 * grant or its client, so no repeat can succeed.
 */
const SESSION_ENDED = new Set([
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
  // OpenAI's own names for a refused refresh token.
  'refresh_token_expired',
  'refresh_token_reused',
  'refresh_token_invalidated',
]);

/** The code of an OAuth error body, which OpenAI wraps in an object. */
const OAuthErrorBodySchema = Schema.Struct({
  error: absentWhenInvalid(
    Schema.Union([Schema.String, Schema.Struct({ code: Schema.String })]),
  ),
});
const decodeErrorBody = Schema.decodeUnknownOption(
  Schema.fromJsonString(OAuthErrorBodySchema),
);

/** A fully read response: status and the body text. */
interface OAuthResponse {
  readonly status: number;
  readonly ok: boolean;
  readonly text: string;
}

/**
 * A form-encoded POST that expects a JSON answer, read whole. Fails with
 * {@link OAuthNetworkError} when the request or its body cannot complete
 * within the timeout; status handling is the caller's.
 */
export const postOAuthForm = Effect.fn('oauthRequest.postOAuthForm')(function* (
  url: string,
  body: URLSearchParams,
): Effect.fn.Return<OAuthResponse, OAuthNetworkError, HttpClient.HttpClient> {
  const client = yield* HttpClient.HttpClient;
  const networkErrorMessage = `Network error contacting ${url}`;
  return yield* Effect.gen(function* () {
    const response = yield* HttpClient.withScope(client).execute(
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.bodyUrlParams(body),
        HttpClientRequest.acceptJson,
      ),
    );
    const text = yield* response.text;
    return {
      status: response.status,
      ok: response.status >= 200 && response.status < 300,
      text,
    };
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) => {
      // Keep the underlying transport error only: HTTP error wrappers also
      // retain the request body, which contains OAuth credentials.
      const cause = error.reason.cause;
      return new OAuthNetworkError({
        message: `${networkErrorMessage}: ${toErrorMessage(cause)}`,
        cause,
      });
    }),
    Effect.timeoutOrElse({
      duration: '30 seconds',
      orElse: () =>
        Effect.fail(
          new OAuthNetworkError({
            message: `${networkErrorMessage}: The operation was aborted due to timeout`,
            cause: undefined,
          }),
        ),
    }),
  );
});

/** The error code a non-ok response names, if its body is an OAuth error. */
export function oauthErrorCode(response: OAuthResponse): string | undefined {
  const error = Option.getOrUndefined(decodeErrorBody(response.text))?.error;
  return typeof error === 'string' ? error : error?.code;
}

/** A non-ok response as its failure. It names the error code and not the
 *  body, which can repeat a credential the request sent. A 401 ends the
 *  session only with a code, known or not: without one, a proxy or a
 *  firewall in between may have answered. */
export function oauthHttpError(
  response: OAuthResponse,
  label: string,
): OAuthHttpError {
  const code = oauthErrorCode(response);
  return new OAuthHttpError({
    message: `${label} failed (HTTP ${response.status})${code ? `: ${code}` : ''}`,
    status: response.status,
    kind:
      code !== undefined && (response.status === 401 || SESSION_ENDED.has(code))
        ? 'fatal'
        : 'transient',
  });
}

/** Parse a successful JSON body through a schema. */
export const parseOAuthJson = Effect.fn('oauthRequest.parseOAuthJson')(
  function* <T>(
    response: OAuthResponse,
    schema: Schema.Codec<T, unknown>,
    unexpectedMessage: string,
  ) {
    return yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(
      response.text,
    ).pipe(
      Effect.mapError(
        (cause) =>
          new OAuthUnexpectedResponse({ message: unexpectedMessage, cause }),
      ),
    );
  },
);
