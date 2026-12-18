/**
 * The subscription coordinator's contract: the session it stores, the
 * {@link SubscriptionCoordinator} a caller holds, and the
 * {@link SubscriptionOAuthPolicy} a provider writes, with the token grant and
 * authorize request its sign-in steps pass between them. The implementation
 * is `SubscriptionOAuthCoordinator.ts`.
 */
import type {
  CredentialStore,
  SecretsFailed,
} from '../providers/credentials.js';
import type {
  LoopbackTransportUnavailableError,
  LoopbackSignInFailed,
} from './loopbackLogin.js';
import type { OAuthRequestError } from './oauthRequest.js';
import type { SubscriptionOAuthError } from './subscriptionOAuthError.js';
import type {
  SubscriptionSessionBaseSchema,
  SubscriptionTokenResponseSchema,
} from './subscriptionSessionSchema.js';
import type { OAuthFormEndpoint } from './formTokenClient.js';
import type { SubscriptionDeviceCodeHandler } from './deviceAuthorization.js';
import type { Effect, Schema } from 'effect';
import type { HttpClient } from 'effect/http';

/** Raw token-endpoint shape shared by authorization-code and refresh grants. */
export type SubscriptionTokenResponse =
  (typeof SubscriptionTokenResponseSchema)['Type'];

/** Canonical stored session: the persisted base schema's shape (its single
 *  source of truth) plus the two optional identity fields the status read
 *  reports. Providers may add fields via intersection types. */
export type SubscriptionSession =
  (typeof SubscriptionSessionBaseSchema)['Type'] & {
    email?: string | undefined;
    accountId?: string | undefined;
  };

/** The authorize URL a loopback login opens, and what its callback checks. */
export interface SubscriptionAuthorizeRequest {
  url: string;
  /** The high-entropy secret carried through the loopback round-trip. */
  verifier: string;
  state: string;
  /** The OIDC nonce the returned ID token must carry. */
  nonce: string;
  redirectUri: string;
  /** The client this attempt authorizes as. */
  clientId: string;
}

/** What a loopback callback delivered: the code, and any client it named. */
export interface SubscriptionCallback {
  readonly code: string;
  readonly clientId: string | undefined;
}

/** One account a subscription holds on this machine. */
export interface SubscriptionAccountStatus {
  /** What `switchTo`, `signOut` and a pinned session read name it by. */
  readonly key: string;
  readonly email?: string | undefined;
  readonly accountId?: string | undefined;
  /** False once it was signed out, or the provider ended its session: it
   *  needs a sign-in, which `signIn…(…, key)` does through its own client. */
  readonly signedIn: boolean;
}

/** The accounts a subscription holds, and the one new work uses. */
export interface SubscriptionSessionStatus {
  readonly accounts: readonly SubscriptionAccountStatus[];
  /** One of `accounts`; absent when none is chosen. */
  readonly active?: SubscriptionAccountStatus | undefined;
}

/** A session read for use, with the key of the account it belongs to. */
export type SubscriptionAccountSession<S extends SubscriptionSession> = S & {
  readonly account: string;
};

/**
 * How reading, refreshing or storing a session fails: the account's own
 * {@link SubscriptionOAuthError}, or the secret store's {@link SecretsFailed}.
 */
export type SubscriptionFailure = SubscriptionOAuthError | SecretsFailed;

/**
 * One provider's subscription accounts over the caller's secret store: the
 * accounts signed in on this machine, the active one new work uses, and
 * each one's session kept fresh. The coordinator runs the provider's
 * sign-in protocol itself; the caller supplies only the presentation. Every
 * program fails with a {@link SubscriptionFailure}; a sign-in also with its
 * transport's own failures.
 */
export interface SubscriptionCoordinator<S extends SubscriptionSession> {
  /** The accounts stored, and the active one. An account whose record
   *  cannot be read is listed as needing a sign-in, with a warning. */
  getStatus(): Effect.Effect<SubscriptionSessionStatus, SubscriptionFailure>;
  /** `account`'s session, or the active account's when omitted, refreshed
   *  when it expires soon. Fails `expired` when there is none, or when the
   *  provider ended it. */
  getFreshSession(
    account?: string,
  ): Effect.Effect<
    SubscriptionAccountSession<S>,
    SubscriptionFailure,
    HttpClient.HttpClient
  >;
  /** Refresh `account` now, while its session still holds `accessToken`:
   *  the provider rejected it before its expiry. */
  refreshRejected(
    account: string,
    accessToken: string,
  ): Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient>;
  /** Make `account` the active one; it must be signed in. */
  switchTo(account: string): Effect.Effect<void, SubscriptionFailure>;
  /** End `account`'s session at the provider, then drop its tokens either
   *  way, keeping the account listed as signed out with the client it
   *  registered; a provider that could not confirm the end fails after the
   *  local sign-out. When it was the active account, the first other account
   *  still signed in becomes active, and with none, no account is. */
  signOut(
    account: string,
  ): Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient>;
  /** Forget a signed-out `account`, and the client it registered. */
  remove(account: string): Effect.Effect<void, SubscriptionFailure>;
  /**
   * Sign in through a browser: bind the provider's loopback callback, show
   * the consent URL with `openBrowser`, and store the session the callback's
   * code grants as the active account. With `account`, sign in again to that
   * stored account, through the client it registered; a grant for another
   * account is rejected. A callback that cannot be bound fails with
   * {@link LoopbackTransportUnavailableError} before anything is asked of
   * the user, and `openBrowser`'s own failure is the sign-in's; a callback
   * that brings no code is {@link LoopbackSignInFailed}.
   */
  readonly signInWithBrowser: <E>(
    openBrowser: (url: string) => Effect.Effect<void, E>,
    account?: string,
  ) => Effect.Effect<
    SubscriptionAccountSession<S>,
    | E
    | LoopbackTransportUnavailableError
    | LoopbackSignInFailed
    | SubscriptionFailure,
    HttpClient.HttpClient
  >;
  /**
   * Sign in with a one-time device code (RFC 8628): `onPrompt` shows the
   * code, and the session is stored as the active account once the user
   * approves; with `account`, only a grant for that stored account is.
   * Absent where the provider has no device-code sign-in.
   */
  readonly signInWithDeviceCode?: (
    onPrompt: SubscriptionDeviceCodeHandler,
    account?: string,
  ) => Effect.Effect<
    SubscriptionAccountSession<S>,
    SubscriptionFailure,
    HttpClient.HttpClient
  >;
}

/** A provider's browser sign-in: its authorization endpoint, the loopback
 *  callback registered for it, and what a code grant goes through. */
export interface BrowserSignIn {
  readonly kind: 'browser';
  readonly ports: readonly number[];
  readonly callbackPath: string;
  readonly url: string;
  readonly scope: string;
  redirectUri(port: number): string;
  readonly params: Readonly<Record<string, string>>;
  /**
   * The provider registers a client per account: the authorize parameters
   * of a sign-in. Without `account`, a sign-in that registers a client
   * through `tokenEndpoint.clientId`, whose callback names the client
   * issued; with it, a sign-in again to that stored account through the
   * client it registered.
   */
  readonly registration: (
    secrets: CredentialStore,
    account?: { readonly email?: string | undefined },
  ) => Effect.Effect<Readonly<Record<string, string>>, SubscriptionFailure>;
  /** Check a code grant before its session is stored, against the nonce
   *  its authorize request sent. `attempt` names the client the grant was
   *  issued to. */
  readonly acceptGrant: (
    tokens: SubscriptionTokenResponse,
    attempt: SubscriptionAuthorizeRequest,
  ) => Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient>;
}

/** Provider-specific policy: every magic URL/claim out of the machine. */
export interface SubscriptionOAuthPolicy<S extends SubscriptionSession> {
  /** The prefix of this provider's credential-store keys: each account's
   *  session is `<secretKey>.account.<key>`, the active account's key is
   *  `<secretKey>.active`. */
  readonly secretKey: string;
  /**
   * The account a grant signed in to, as text no other account gives: the
   * person, and the workspace where the provider has several. Undefined:
   * the grant does not say, and the sign-in fails.
   */
  readonly accountOf: (tokens: SubscriptionTokenResponse) => string | undefined;
  /** The persisted session bundle's schema. */
  readonly sessionSchema: Schema.Codec<S, unknown>;
  /** Form token endpoint the token grants go to. */
  readonly tokenEndpoint: OAuthFormEndpoint;
  /** The provider's name in sign-in prompts and errors. */
  readonly displayName: string;
  /** How a person signs in: through a browser, or with a device code. */
  readonly signIn:
    | BrowserSignIn
    | {
        readonly kind: 'device';
        /** The provider's device-code grant: show the code with
         *  `onPrompt`, poll until the user approves, and answer the
         *  tokens. */
        readonly grant: (
          onPrompt: SubscriptionDeviceCodeHandler,
        ) => Effect.Effect<
          SubscriptionTokenResponse,
          OAuthRequestError | SubscriptionOAuthError,
          HttpClient.HttpClient
        >;
      };
  /** End a session at the provider before sign-out deletes it (token
   *  revocation). */
  readonly endSession: (
    session: S,
  ) => Effect.Effect<void, SubscriptionOAuthError, HttpClient.HttpClient>;
  /** Token response to session. Must not throw: it runs in `Effect.succeed`. */
  buildSession(
    tokens: SubscriptionTokenResponse,
    refreshToken: string,
    nowMs: number,
    previous?: S,
  ): S;
}
