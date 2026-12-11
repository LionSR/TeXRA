/**
 * Host-neutral coordinator for a subscription OAuth session (ChatGPT, Grok, …).
 *
 * The one lock around a provider's stored session, over the caller's secret
 * store. Provider differences (endpoints, claims, the device grant) live in
 * the {@link SubscriptionOAuthPolicy}; this class owns one lock around every
 * read-then-write of the stored session: a refresh, a sign-in's store and a
 * sign-out's delete take turns, so concurrent callers that find a session
 * expiring share the refresh the first of them made, and a sign-in or a
 * sign-out waits for an exchange in flight instead of racing it.
 *
 * Every method is an Effect program the caller yields or runs at its own
 * edge. A program fails with {@link SubscriptionOAuthError} or with the
 * secret store's own {@link SecretsFailed}; a sign-in also with its
 * transport's failures, as {@link SubscriptionCoordinator} names them.
 */
// Third-party imports
import { Clock, Effect, Exit, Result, Schema, Semaphore } from 'effect';

// Local imports
import { toErrorMessage } from '../errors.js';

import {
  exchangeAuthorizationCode,
  refreshOAuthTokens,
} from './formTokenClient.js';
import { loginWithLoopback } from './loopbackLogin.js';
import { authorizeRequest } from './pkce.js';
import { SubscriptionOAuthError } from './subscriptionOAuthError.js';
import type { OAuthRequestError } from './oauthRequest.js';
import type {
  CredentialStore,
  SecretsFailed,
} from '../providers/credentials.js';
import type {
  SubscriptionAuthorizeRequest,
  SubscriptionCallback,
  SubscriptionCoordinator,
  SubscriptionFailure,
  SubscriptionOAuthPolicy,
  SubscriptionSession,
  SubscriptionSessionStatus,
  SubscriptionTokenResponse,
} from './subscriptionCoordinator.js';
import type { HttpClient } from 'effect/http';

/** Refresh this long before expiry (the Codex CLI's and Zed's buffer). */
const REFRESH_BUFFER_MS = 5 * 60 * 1000;

/** A token-grant failure as the coordinator's one error type, so a caller
 *  reads the grant's message, kind and status as it reads every other
 *  sign-in failure. */
function grantFailure(error: OAuthRequestError): SubscriptionOAuthError {
  switch (error._tag) {
    case 'OAuthHttpError':
      return new SubscriptionOAuthError({
        message: error.message,
        kind: error.kind,
        status: error.status,
      });
    case 'OAuthNetworkError':
    case 'OAuthUnexpectedResponse':
      return new SubscriptionOAuthError({
        message: error.message,
        kind: 'transient',
        cause: error.cause,
      });
  }
}

/** The {@link SubscriptionCoordinator} over a provider's policy. */
export class SubscriptionOAuthCoordinator<
  S extends SubscriptionSession,
> implements SubscriptionCoordinator<S> {
  /**
   * The coordinator of `policy`'s session in `secrets`, with its own lock.
   * Refresh tokens may rotate on use, so every caller of one store's session
   * must hold the one coordinator made for it (`SubscriptionAccounts`).
   */
  static make<S extends SubscriptionSession>(
    secrets: CredentialStore,
    policy: SubscriptionOAuthPolicy<S>,
  ): Effect.Effect<SubscriptionCoordinator<S>> {
    return Effect.map(
      Semaphore.make(1),
      (lock) => new SubscriptionOAuthCoordinator(secrets, policy, lock),
    );
  }

  private readonly secrets: CredentialStore;
  private readonly policy: SubscriptionOAuthPolicy<S>;
  /** Held across every read-then-write of the stored session. */
  private readonly lock: Semaphore.Semaphore;
  readonly signInWithDeviceCode?: SubscriptionCoordinator<S>['signInWithDeviceCode'];

  private constructor(
    secrets: CredentialStore,
    policy: SubscriptionOAuthPolicy<S>,
    lock: Semaphore.Semaphore,
  ) {
    this.secrets = secrets;
    this.policy = policy;
    this.lock = lock;
    const { deviceGrant } = policy;
    // The store is uninterruptible once it starts, so an approved grant is
    // kept whoever stops waiting.
    if (deviceGrant !== undefined)
      this.signInWithDeviceCode = (onPrompt) =>
        deviceGrant(onPrompt).pipe(
          Effect.mapError((error) =>
            error._tag === 'SubscriptionOAuthError'
              ? error
              : grantFailure(error),
          ),
          Effect.flatMap((tokens) => this.storeTokens(tokens)),
        );
  }

  // Bound, like the device sign-in: a caller hands a sign-in around apart
  // from its account.
  readonly signInWithBrowser: SubscriptionCoordinator<S>['signInWithBrowser'] =
    (openBrowser) => {
      const { browser, displayName } = this.policy;
      if (browser === undefined)
        return Effect.fail(
          new SubscriptionOAuthError({
            message: `${displayName} uses device-code sign-in.`,
            kind: 'config',
          }),
        );
      return loginWithLoopback({
        loopback: { ...browser, displayName },
        authorize: (port) => this.buildAuthorizeRequest(browser, port),
        exchange: (request, callback) => this.loginWithCode(request, callback),
        openBrowser,
      });
    };

  /**
   * The stored session, or null when none is stored. A stored session that
   * does not parse is not "never signed in": it fails `fatal`, so the
   * caller asks for a fresh sign-in, which overwrites it.
   */
  private readonly loadSession = Effect.fn(
    'SubscriptionOAuthCoordinator.loadSession',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
  ): Effect.fn.Return<S | null, SubscriptionFailure> {
    const raw = yield* this.secrets.get(this.policy.secretKey);
    if (!raw) return null;
    const parsed = Schema.decodeUnknownResult(
      Schema.fromJsonString(this.policy.sessionSchema),
    )(raw);
    if (Result.isSuccess(parsed)) return parsed.success;
    return yield* new SubscriptionOAuthError({
      message: `The stored subscription session is unreadable; sign in again: ${toErrorMessage(parsed.failure)}`,
      kind: 'fatal',
    });
  });

  /** Signed-in status of the stored session. */
  getStatus(): Effect.Effect<SubscriptionSessionStatus, SubscriptionFailure> {
    return Effect.map(this.loadSession(), (session) =>
      session
        ? {
            signedIn: true,
            email: session.email,
            accountId: session.accountId,
          }
        : { signedIn: false },
    );
  }

  /** The PKCE authorize request for a loopback callback on `port`. */
  private readonly buildAuthorizeRequest = Effect.fn(
    'SubscriptionOAuthCoordinator.buildAuthorizeRequest',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    browser: NonNullable<SubscriptionOAuthPolicy<S>['browser']>,
    port: number,
  ) {
    const { registration, acceptGrant, tokenEndpoint } = this.policy;
    const client = registration
      ? yield* registration(this.secrets)
      : { clientId: tokenEndpoint.clientId, registering: false, params: {} };
    return authorizeRequest(browser, acceptGrant !== undefined, port, client);
  });

  /** Whether `session` needs a refresh at `now`, a `Clock` reading. */
  private isExpiringSoon(session: S, now: number): boolean {
    return now + REFRESH_BUFFER_MS >= session.expiresAtMs;
  }

  /**
   * The provider rejected `token` early (revoked, or expired server-side):
   * refresh while the stored session still holds it, so calls that sent one
   * token rotate it once. A fatal refresh clears the session.
   */
  refreshRejected(
    token: string,
  ): Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient> {
    return Effect.asVoid(this.getFreshSession(token));
  }

  private store(session: S): Effect.Effect<void, SecretsFailed> {
    return this.secrets.set(this.policy.secretKey, JSON.stringify(session));
  }

  private buildSession(
    tokens: SubscriptionTokenResponse,
    previous?: S,
    clientId: string | undefined = previous?.clientId,
  ): Effect.Effect<S, SubscriptionOAuthError> {
    const refreshToken = tokens.refresh_token ?? previous?.refreshToken;
    return refreshToken
      ? Effect.map(Clock.currentTimeMillis, (now) => {
          const session = this.policy.buildSession(
            tokens,
            refreshToken,
            now,
            previous,
          );
          return clientId === undefined ? session : { ...session, clientId };
        })
      : Effect.fail(
          new SubscriptionOAuthError({
            message: 'OAuth response did not include a refresh token.',
            kind: 'config',
          }),
        );
  }

  /** End the stored session at the provider, then delete it either way; a
   *  failed end is reported after, and an unreadable session (which cannot be
   *  ended) is deleted with a warning. Under the lock, after any refresh in
   *  flight, so the token ended is the one a refresh rotated to, not the one
   *  it replaced. */
  readonly signOut = Effect.fn('SubscriptionOAuthCoordinator.signOut')(
    function* (this: SubscriptionOAuthCoordinator<S>) {
      const { endSession } = this.policy;
      const ended = yield* this.lock.withPermit(
        Effect.gen({ self: this }, function* () {
          const ended = yield* Effect.exit(
            this.loadSession().pipe(
              // An unreadable session can't be ended at the provider, but the
              // sign-out still deletes it; say what was left undone.
              Effect.catchTag('SubscriptionOAuthError', (error) =>
                Effect.as(
                  endSession
                    ? Effect.logWarning(
                        `${this.policy.secretKey}: signed out locally; the provider session was not ended because the stored session is unreadable`,
                      ).pipe(Effect.annotateLogs({ data: error.message }))
                    : Effect.void,
                  null,
                ),
              ),
              Effect.flatMap((session) =>
                session && endSession ? endSession(session) : Effect.void,
              ),
            ),
          );
          yield* Effect.uninterruptible(
            this.secrets.delete(this.policy.secretKey),
          );
          return ended;
        }),
      );
      if (Exit.isFailure(ended)) return yield* Effect.failCause(ended.cause);
    },
  );

  /**
   * Persist tokens from a completed grant: the session built from them
   * becomes the stored one, after any refresh in flight.
   */
  private readonly storeTokens = Effect.fn(
    'SubscriptionOAuthCoordinator.storeTokens',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    tokens: SubscriptionTokenResponse,
    clientId?: string,
  ) {
    const session = yield* this.buildSession(tokens, undefined, clientId);
    yield* this.lock.withPermit(Effect.uninterruptible(this.store(session)));
    return session;
  });

  /**
   * The code exchange, yielded by the loopback login so its interruption
   * reaches the exchange and the store. A registering attempt takes the
   * client the callback names; a returning one rejects any other.
   */
  private readonly loginWithCode = Effect.fn(
    'SubscriptionOAuthCoordinator.loginWithCode',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    request: SubscriptionAuthorizeRequest,
    callback: SubscriptionCallback,
  ) {
    const clientId = request.registering ? callback.clientId : request.clientId;
    if (
      clientId === undefined ||
      (callback.clientId !== undefined && callback.clientId !== clientId)
    ) {
      return yield* new SubscriptionOAuthError({
        message: 'Sign-in did not confirm the client it used. Sign in again.',
        kind: 'config',
      });
    }
    const tokens = yield* Effect.mapError(
      exchangeAuthorizationCode(this.policy.tokenEndpoint, {
        code: callback.code,
        verifier: request.verifier,
        redirectUri: request.redirectUri,
        clientId,
      }),
      grantFailure,
    );
    if (this.policy.acceptGrant)
      yield* this.policy.acceptGrant(
        tokens,
        { ...request, clientId },
        this.secrets,
      );
    return yield* this.storeTokens(tokens, clientId);
  });

  /**
   * The stored session, refreshed when expiring soon or when it still holds
   * `rejected`. Under the lock, so a caller that waited for another's refresh
   * finds the refreshed session and refreshes nothing. The exchange and the
   * store are one uninterruptible step: a provider that rotates a single-use
   * refresh token on the exchange must see the new one stored, whoever stops
   * waiting; the token request carries its own deadline.
   */
  readonly getFreshSession = Effect.fn(
    'SubscriptionOAuthCoordinator.getFreshSession',
  )(function* (this: SubscriptionOAuthCoordinator<S>, rejected?: string) {
    return yield* this.lock.withPermit(
      Effect.gen({ self: this }, function* () {
        const session = yield* this.loadSession();
        if (!session) {
          return yield* new SubscriptionOAuthError({
            message: `Not signed in with ${this.policy.displayName}. Run sign-in first.`,
            kind: 'expired',
          });
        }
        if (
          session.accessToken !== rejected &&
          !this.isExpiringSoon(session, yield* Clock.currentTimeMillis)
        )
          return session;
        return yield* Effect.uninterruptible(this.refresh(session));
      }),
    );
  });

  /**
   * Exchange `previous`'s refresh token and store the session it buys.
   *
   * The lock holds the stored session unchanged against this process only.
   * The credential file is shared by every host, so a fatal refusal can
   * mean another process spent the token first: the session it stored is
   * then the live one, and this call adopts it. A refused session that is
   * still the stored one is deleted.
   */
  private readonly refresh = Effect.fn('SubscriptionOAuthCoordinator.refresh')(
    function* (this: SubscriptionOAuthCoordinator<S>, previous: S) {
      const exchange = yield* refreshOAuthTokens(
        this.policy.tokenEndpoint,
        previous.refreshToken,
        previous.clientId ?? this.policy.tokenEndpoint.clientId,
      ).pipe(
        Effect.mapError(grantFailure),
        // A success is the tokens; a failure here is the session to adopt.
        Effect.map((tokens) => Result.succeed(tokens)),
        Effect.catchIf(
          (error) => error.kind === 'fatal',
          (error) =>
            Effect.gen({ self: this }, function* () {
              // A stored session that cannot be read is no session to
              // adopt; the delete below reports a store that cannot be
              // reached.
              const stored = yield* this.loadSession().pipe(
                Effect.orElseSucceed(() => null),
              );
              if (
                stored !== null &&
                stored.refreshToken !== previous.refreshToken
              )
                return Result.fail(stored);
              yield* this.secrets.delete(this.policy.secretKey);
              return yield* error;
            }),
        ),
      );
      if (Result.isFailure(exchange)) return exchange.failure;
      const session = yield* this.buildSession(exchange.success, previous);
      yield* this.store(session);
      return session;
    },
  );
}
