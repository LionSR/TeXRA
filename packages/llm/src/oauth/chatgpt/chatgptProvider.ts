/**
 * "Sign in with ChatGPT": OpenAI's token sharing for open-source agents, in
 * which a ChatGPT plan pays for Responses API calls the user's own agent
 * makes. Its constants, session schema, ID-token check, OAuth policy (its
 * account is `SubscriptionAccounts`'s), and the loopback sign-in.
 *
 * Adding an account registers a client (`dynamic_agent_client`) for the
 * account chosen on OpenAI's page, and the session's refreshes use the client
 * OpenAI issued then. OpenAI binds an issued client to that account and
 * workspace, and refuses it for any other on its own page, with no callback;
 * so only a sign-in again to a stored account uses its client, as OpenAI
 * asks (Accounts and sessions), with the account's email as `login_hint`
 * and no `agent_name_hint`. Tokens are scoped
 * to the public Responses API (`resource`), OpenAI's own endpoint, which the
 * route decision names for the subscription route. Keep every sign-in magic
 * value here, so an upstream change is a one-file edit.
 *
 * Source: developers.openai.com/siwc/token-sharing-open-source (register an
 * open-source client; models and inference; preview limitations).
 */

// Node imports

// Third-party imports
import { Effect, Option, Schedule, Schema, SchemaGetter, Struct } from 'effect';

// Local imports
import {
  NonEmptyJwtClaim,
  absentWhenInvalid,
  decodeJwtClaimsWithSchema,
} from '../jwtDecode.js';
import { verifyIdToken } from '../idToken.js';
import { oauthHttpError, postOAuthForm } from '../oauthRequest.js';
import { SubscriptionOAuthError } from '../subscriptionOAuthError.js';
import {
  SubscriptionSessionBaseSchema,
  SubscriptionTokenResponseSchema,
} from '../subscriptionSessionSchema.js';
import { isRetryableStatus } from '../../errors.js';
import { OPENAI_DEFAULT_ENDPOINT } from '../../providers/providerPlugins.js';
import type { ClientIdentity } from '../../node.js';
import type {
  CredentialStore,
  SecretsFailed,
} from '../../providers/credentials.js';
import type {
  SubscriptionAuthorizeRequest,
  BrowserSignIn,
  SubscriptionOAuthPolicy,
  SubscriptionTokenResponse,
} from '../subscriptionCoordinator.js';

/** OpenAI auth issuer; also the ID token's `iss`. */
const CHATGPT_ISSUER = 'https://auth.openai.com';

const CHATGPT_AUTHORIZE_URL = `${CHATGPT_ISSUER}/api/accounts/authorize`;
const CHATGPT_TOKEN_URL = `${CHATGPT_ISSUER}/api/accounts/oauth/token`;
const CHATGPT_REVOKE_URL = `${CHATGPT_ISSUER}/api/accounts/oauth/revoke`;
/** Where OpenAI's ID tokens come from and the keys that sign them. */
const OPENAI_ID_TOKENS = {
  issuer: CHATGPT_ISSUER,
  jwksUrl: `${CHATGPT_ISSUER}/.well-known/jwks.json`,
  name: 'ChatGPT',
};

/** The API the tokens are issued for, sent with the authorize request and
 *  every grant: the endpoint the subscription route sends to. */
const CHATGPT_RESOURCE = OPENAI_DEFAULT_ENDPOINT;

/** The scope that lets the plan pay for inference. A user can decline it on
 *  the consent page, which leaves a token good for identity only. */
const TOKEN_SHARING_SCOPE = 'chatgpt.tokens.use.direct';

const CHATGPT_SCOPE = `openid profile email offline_access resource.invoke ${TOKEN_SHARING_SCOPE}`;

/** The reserved client id every sign-in registers through. */
const REGISTRATION_CLIENT_ID = 'dynamic_agent_client';

/**
 * The loopback callback. Only the port may differ between sign-ins, and the
 * host must be `127.0.0.1`, not `localhost`. 1455 first, as OpenAI's
 * examples use; any free port when it is taken.
 */
const CHATGPT_CALLBACK_PORTS = Object.freeze([1455, 0]);
const CHATGPT_CALLBACK_PATH = '/auth/callback';

/**
 * Secret-storage keys. Outside the `apiKey.<provider>` namespace so they never
 * collide with the API-key scans, and so a session is never read as a key.
 * The accounts are `auth.chatgpt.account.<key>`. The host id outlives
 * sign-out: OpenAI asks for one stable id per machine.
 */
const CHATGPT_SESSION_SECRET_KEY = 'auth.chatgpt';
const CHATGPT_HOST_ID_SECRET_KEY = 'auth.chatgpt.host-id';

/** The persisted OAuth session bundle (stored as JSON under one secret key). */
const ChatgptSessionSchema = SubscriptionSessionBaseSchema.mapFields(
  Struct.assign({
    accountId: Schema.optional(Schema.NonEmptyString),
    email: Schema.optional(Schema.NonEmptyString),
    /** The ChatGPT plan the token was issued for (`plus`, `pro`, ...). */
    planType: Schema.optional(Schema.NonEmptyString),
  }),
);
/** A stored ChatGPT session. */
export type ChatgptSession = typeof ChatgptSessionSchema.Type;

// Display claims. The ID token's signature is checked once, at sign-in
// (`verifyIdToken`); these reads only name the account and plan in the UI, so
// a malformed claim degrades to `undefined` instead of failing the session.

/** JWT claim namespace holding the ChatGPT account id and plan. */
const CHATGPT_AUTH_CLAIM = 'https://api.openai.com/auth';

const ChatgptClaimsSchema = Schema.Struct({
  subject: Schema.optional(Schema.String),
  accountId: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  planType: Schema.optional(Schema.String),
});
type ChatgptClaims = typeof ChatgptClaimsSchema.Type;

/** Validates an untrusted decoded JWT payload and distills the claims read. */
const ChatgptJwtPayloadSchema = Schema.Struct({
  sub: NonEmptyJwtClaim,
  chatgpt_account_id: NonEmptyJwtClaim,
  chatgpt_plan_type: NonEmptyJwtClaim,
  [CHATGPT_AUTH_CLAIM]: absentWhenInvalid(
    Schema.Struct({
      chatgpt_account_id: NonEmptyJwtClaim,
      chatgpt_plan_type: NonEmptyJwtClaim,
    }),
  ),
  organizations: absentWhenInvalid(
    Schema.Array(
      Schema.Struct({ id: NonEmptyJwtClaim }).pipe(
        Schema.catchDecoding(() =>
          Effect.succeed(Option.some({ id: undefined })),
        ),
      ),
    ),
  ),
  email: NonEmptyJwtClaim,
}).pipe(
  Schema.decodeTo(ChatgptClaimsSchema, {
    decode: SchemaGetter.transform((claims) => ({
      subject: claims.sub,
      accountId:
        claims.chatgpt_account_id ??
        claims[CHATGPT_AUTH_CLAIM]?.chatgpt_account_id ??
        claims.organizations?.[0]?.id,
      email: claims.email,
      planType:
        claims.chatgpt_plan_type ??
        claims[CHATGPT_AUTH_CLAIM]?.chatgpt_plan_type,
    })),
    encode: SchemaGetter.forbidden(() => 'decode-only'),
  }),
);

const EMPTY_CLAIMS: ChatgptClaims = {};

/** Subject, account id, email and plan, from the ID token first, field by
 *  field. */
function extractChatgptClaims(
  idToken: string | undefined,
  accessToken: string | undefined,
): ChatgptClaims {
  const decode = (token: string): ChatgptClaims =>
    decodeJwtClaimsWithSchema(token, ChatgptJwtPayloadSchema, EMPTY_CLAIMS);
  const id = idToken ? decode(idToken) : undefined;
  const access = accessToken ? decode(accessToken) : undefined;
  return {
    subject: id?.subject ?? access?.subject,
    accountId: id?.accountId ?? access?.accountId,
    email: id?.email ?? access?.email,
    planType: id?.planType ?? access?.planType,
  };
}

/**
 * A code grant is accepted only with plan usage granted and a verified ID
 * token: the ID token alone does not authorize plan usage. A declined plan
 * stores nothing, and the next sign-in registers again, which shows the
 * consent page again.
 */
const acceptChatgptGrant = Effect.fn('chatgpt.acceptGrant')(function* (
  tokens: SubscriptionTokenResponse,
  attempt: SubscriptionAuthorizeRequest,
  client: ClientIdentity,
) {
  if (!tokens.id_token) {
    return yield* new SubscriptionOAuthError({
      message: 'ChatGPT sign-in did not return an ID token. Sign in again.',
      kind: 'config',
    });
  }
  yield* verifyIdToken(OPENAI_ID_TOKENS, tokens.id_token, attempt);
  // A token response names its scopes only when they differ from the request
  // (RFC 6749 §5.1), so an absent `scope` granted everything asked for.
  if (
    tokens.scope != null &&
    !tokens.scope.split(' ').includes(TOKEN_SHARING_SCOPE)
  ) {
    return yield* new SubscriptionOAuthError({
      message: `ChatGPT sign-in finished without plan usage. Sign in again and allow ${client.name} to use your ChatGPT plan, or use an OpenAI API key.`,
      kind: 'config',
    });
  }
});

/** Revoke the refresh token (RFC 7009) before sign-out deletes it, retrying a
 *  network failure or a status `isRetryableStatus` calls transient; an
 *  unconfirmed revocation tells the user how to end the session in ChatGPT,
 *  after sign-out deletes the tokens anyway. */
const revokeSession = Effect.fn('chatgpt.revokeSession')(function* (
  session: ChatgptSession,
  client: ClientIdentity,
) {
  const body = new URLSearchParams({
    token: session.refreshToken,
    token_type_hint: 'refresh_token',
    client_id: session.clientId ?? REGISTRATION_CLIENT_ID,
  });
  yield* Effect.flatMap(postOAuthForm(CHATGPT_REVOKE_URL, body), (response) =>
    response.ok ? Effect.void : oauthHttpError(response, 'Token revocation'),
  ).pipe(
    Effect.retry({
      times: 2,
      schedule: Schedule.exponential('1 second'),
      while: (error) =>
        error._tag === 'OAuthNetworkError' ||
        (error._tag === 'OAuthHttpError' && isRetryableStatus(error.status)),
    }),
    Effect.mapError(
      (cause) =>
        new SubscriptionOAuthError({
          message: `Signed out of ChatGPT on this machine, but OpenAI did not confirm that the session was revoked (${cause.message}). To end it, disconnect ${client.name} in ChatGPT settings.`,
          kind: 'transient',
          cause,
        }),
    ),
  );
});

/** This machine's stable id for OpenAI, created on first use. */
const hostId = Effect.fn('chatgpt.hostId')(function* (
  secrets: CredentialStore,
): Effect.fn.Return<string, SecretsFailed> {
  const stored = yield* secrets.get(CHATGPT_HOST_ID_SECRET_KEY);
  if (stored) return stored;
  const created = `urn:uuid:${crypto.randomUUID()}`;
  yield* secrets.set(CHATGPT_HOST_ID_SECRET_KEY, created);
  return created;
});

/**
 * The ChatGPT sign-in policy for the shared `SubscriptionOAuthCoordinator`.
 * Single-flight refresh, storage races and error mapping live in the shared
 * machine; this names the endpoints, the per-account client and the grant
 * check. Adding an account registers its client under `client.name`, the
 * name OpenAI shows the person.
 */
export const chatgptPolicy = (
  client: ClientIdentity,
): SubscriptionOAuthPolicy<ChatgptSession> =>
  Object.freeze<SubscriptionOAuthPolicy<ChatgptSession>>({
    secretKey: CHATGPT_SESSION_SECRET_KEY,
    sessionSchema: ChatgptSessionSchema,
    tokenEndpoint: Object.freeze({
      tokenUrl: CHATGPT_TOKEN_URL,
      // Every stored session carries the client it registered; this is only
      // the registration id every authorize request names.
      clientId: REGISTRATION_CLIENT_ID,
      tokenResponseSchema: SubscriptionTokenResponseSchema,
      params: Object.freeze({ resource: CHATGPT_RESOURCE }),
    }),
    displayName: 'ChatGPT',
    signIn: Object.freeze<BrowserSignIn>({
      kind: 'browser',
      ports: CHATGPT_CALLBACK_PORTS,
      callbackPath: CHATGPT_CALLBACK_PATH,
      url: CHATGPT_AUTHORIZE_URL,
      scope: CHATGPT_SCOPE,
      redirectUri: (port: number) =>
        `http://127.0.0.1:${port}${CHATGPT_CALLBACK_PATH}`,
      params: Object.freeze({ resource: CHATGPT_RESOURCE }),
      registration: Effect.fnUntraced(function* (secrets, account) {
        const params: Record<string, string> = {
          ext_agent_host_id: yield* hostId(secrets),
        };
        if (account === undefined) params.agent_name_hint = client.name;
        else if (account.email !== undefined) params.login_hint = account.email;
        return params;
      }),
      acceptGrant: (tokens, attempt) =>
        acceptChatgptGrant(tokens, attempt, client),
    }),
    // The person, and the workspace: OpenAI binds a client to both.
    accountOf: (tokens) => {
      const { subject, accountId } = extractChatgptClaims(
        tokens.id_token ?? undefined,
        tokens.access_token,
      );
      return subject && `${subject} ${accountId ?? ''}`;
    },
    endSession: (session) => revokeSession(session, client),
    buildSession(tokens, refreshToken, nowMs, previous) {
      const claims = extractChatgptClaims(
        tokens.id_token ?? undefined,
        tokens.access_token,
      );
      return {
        accessToken: tokens.access_token,
        refreshToken,
        expiresAtMs: nowMs + tokens.expires_in * 1000,
        accountId: claims.accountId ?? previous?.accountId,
        email: claims.email ?? previous?.email,
        planType: claims.planType ?? previous?.planType,
      };
    },
  });
