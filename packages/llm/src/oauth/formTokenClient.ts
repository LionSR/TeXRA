/**
 * Shared OAuth2 form-encoded token operations (authorization_code + refresh).
 *
 * Declarative: providers declare an {@link OAuthFormEndpoint} and call the
 * two programs. A device flow is its provider's own program over
 * `oauthRequest.ts`.
 */
// Third-party imports
import { Effect, Schedule } from 'effect';

// Local imports
import { isRetryableStatus } from '../errors.js';
import {
  oauthHttpError,
  parseOAuthJson,
  postOAuthForm,
} from './oauthRequest.js';
import { SubscriptionTokenResponseSchema } from './subscriptionSessionSchema.js';

/**
 * Provider-declared form OAuth endpoint. Data only — no methods.
 * Used for token grants (code exchange + refresh) and revocation.
 */
export interface OAuthFormEndpoint {
  readonly tokenUrl: string;
  /** RFC 7009 revocation endpoint. */
  readonly revokeUrl: string;
  /** The client a grant names when the session carries none of its own. */
  readonly clientId: string;
  /** Form fields every grant sends, such as an RFC 8707 `resource`. */
  readonly params?: Readonly<Record<string, string>>;
}

/** One token grant: form POST, ok-status check, schema parse. */
const tokenGrant = Effect.fn('formTokenClient.tokenGrant')(function* (
  endpoint: OAuthFormEndpoint,
  body: URLSearchParams,
  label: string,
) {
  const response = yield* postOAuthForm(endpoint.tokenUrl, body);
  if (!response.ok) return yield* oauthHttpError(response, label);
  return yield* parseOAuthJson(
    response,
    SubscriptionTokenResponseSchema,
    `${label} returned an unexpected token response`,
  );
});

/** Exchange an authorization code for tokens (PKCE loopback). */
export const exchangeAuthorizationCode = Effect.fn(
  'formTokenClient.exchangeAuthorizationCode',
)(function* (
  endpoint: OAuthFormEndpoint,
  params: {
    code: string;
    verifier: string;
    redirectUri: string;
    clientId: string;
  },
) {
  return yield* tokenGrant(
    endpoint,
    new URLSearchParams({
      ...endpoint.params,
      grant_type: 'authorization_code',
      client_id: params.clientId,
      code: params.code,
      code_verifier: params.verifier,
      redirect_uri: params.redirectUri,
    }),
    'Authorization code exchange',
  );
});

/** Refresh tokens with a refresh_token grant. */
export const refreshOAuthTokens = Effect.fn(
  'formTokenClient.refreshOAuthTokens',
)(function* (
  endpoint: OAuthFormEndpoint,
  refreshToken: string,
  clientId: string,
) {
  return yield* tokenGrant(
    endpoint,
    new URLSearchParams({
      ...endpoint.params,
      grant_type: 'refresh_token',
      client_id: clientId,
      refresh_token: refreshToken,
    }),
    'Token refresh',
  );
});

/** How long a sign-out waits for its revocation, repeats included. */
const REVOKE_DEADLINE = '30 seconds';
/** One revocation request's share of {@link REVOKE_DEADLINE}: the retry's
 *  three requests and its 1 s and 2 s waits take 3 × 8 + 3 = 27 s, so a
 *  request that gets no answer is repeated and the last one still ends in
 *  its own error rather than the deadline's. */
const REVOKE_ATTEMPT = '8 seconds';

/** Revoke a refresh token (RFC 7009), repeating a request that got no answer
 *  or a retryable status within {@link REVOKE_DEADLINE}. */
export const revokeRefreshToken = Effect.fn(
  'formTokenClient.revokeRefreshToken',
)(function* (
  endpoint: OAuthFormEndpoint,
  refreshToken: string,
  clientId: string,
) {
  yield* postOAuthForm(
    endpoint.revokeUrl,
    new URLSearchParams({
      token: refreshToken,
      token_type_hint: 'refresh_token',
      client_id: clientId,
    }),
    REVOKE_ATTEMPT,
  ).pipe(
    Effect.flatMap((response) =>
      response.ok
        ? Effect.void
        : Effect.fail(oauthHttpError(response, 'Token revocation')),
    ),
    Effect.retry({
      times: 2,
      schedule: Schedule.exponential('1 second'),
      while: ({ status }) => status === undefined || isRetryableStatus(status),
    }),
    Effect.timeout(REVOKE_DEADLINE),
  );
});
