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
import { Effect, Schema } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';

// Local imports
import {
  isAuthFailureStatus,
  isRetryableStatus,
  toErrorMessage,
} from '../errors.js';
import {
  SubscriptionOAuthErrorKindSchema,
  type SubscriptionOAuthErrorKind,
} from './subscriptionOAuthError.js';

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

/** A grant rejection (a 400, or a rejected credential) is the session's
 *  end; everything else may pass. */
export function oauthTokenErrorKind(
  status: number,
): SubscriptionOAuthErrorKind {
  return status === 400 || isAuthFailureStatus(status) ? 'fatal' : 'transient';
}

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

/** Fail with {@link OAuthHttpError} describing a non-ok response. */
export const oauthHttpError = Effect.fn('oauthRequest.oauthHttpError')(
  function* (response: OAuthResponse, label: string) {
    const detail = response.text;
    return yield* new OAuthHttpError({
      message: `${label} failed (HTTP ${response.status})${detail ? `: ${detail}` : ''}`,
      status: response.status,
      kind: oauthTokenErrorKind(response.status),
    });
  },
);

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
