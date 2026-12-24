/**
 * Host-neutral coordinator for a subscription's OAuth accounts (ChatGPT,
 * Grok, …).
 *
 * Each account a person signs in to on this machine is one record in the
 * caller's secret store, `<secretKey>.account.<key>`, and
 * `<secretKey>.active` names the account new work uses. One record per
 * account, so processes that share the store write different keys, never
 * one list. A record is the account's session, or, once it was signed out,
 * the account and the client it registered, kept for a later sign-in to the
 * same account. A refresh token the provider refused is named under
 * `<secretKey>.refused.<key>`: a session that still holds it reads as signed
 * out, and one that another process stored since does not. Provider differences
 * (endpoints, claims, the device grant) live in the
 * {@link SubscriptionOAuthPolicy}; this class owns one lock around every
 * read-then-write of the records: a refresh, a sign-in's store, a switch
 * and a sign-out take turns, so concurrent callers that find a session
 * expiring share the refresh the first of them made, and a sign-in or a
 * sign-out waits for an exchange in flight instead of racing it.
 *
 * Every method is an Effect program the caller yields or runs at its own
 * edge. A program fails with {@link SubscriptionOAuthError} or with the
 * secret store's own `SecretsFailed`; a sign-in also with its
 * transport's failures, as {@link SubscriptionCoordinator} names them.
 */
// Node imports
import { hash } from 'node:crypto';

// Third-party imports
import {
  Clock,
  Effect,
  Exit,
  Result,
  Schedule,
  Schema,
  Semaphore,
} from 'effect';

// Local imports
import { toErrorMessage } from '../errors.js';

import {
  exchangeAuthorizationCode,
  refreshOAuthTokens,
  revokeRefreshToken,
} from './formTokenClient.js';
import { tokenExpiry } from './jwtDecode.js';
import { loginWithLoopback } from './loopbackLogin.js';
import { authorizeRequest } from './pkce.js';
import { SubscriptionOAuthError } from './subscriptionOAuthError.js';
import type { OAuthRequestError } from './oauthRequest.js';
import type { CredentialStore } from '../providers/credentials.js';
import type {
  BrowserSignIn,
  SubscriptionAccountSession,
  SubscriptionAccountStatus,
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

/** How long a refused refresh looks for the session of the process that
 *  spent the token first. */
const ADOPTION_WAIT = {
  schedule: Schedule.spaced('200 millis'),
  times: 10,
} as const;

/** A signed-out account: who it is, and the client it registered, which a
 *  sign-in again to it uses. */
const SignedOutSchema = Schema.Struct({
  signedOut: Schema.Literal(true),
  email: Schema.optional(Schema.NonEmptyString),
  accountId: Schema.optional(Schema.NonEmptyString),
  clientId: Schema.optional(Schema.NonEmptyString),
});
type SignedOut = typeof SignedOutSchema.Type;

/** The signed-out record of `record`'s account. */
const signedOut = (
  record: Pick<SubscriptionSession, 'email' | 'accountId' | 'clientId'>,
): SignedOut => ({
  signedOut: true,
  ...(record.email !== undefined && { email: record.email }),
  ...(record.accountId !== undefined && { accountId: record.accountId }),
  ...(record.clientId !== undefined && { clientId: record.clientId }),
});

/** A short name for `text` that does not give it away. */
const digest = (text: string): string =>
  hash('sha256', text, 'hex').slice(0, 16);

const isSignedOut = <S extends SubscriptionSession>(
  record: S | SignedOut,
): record is SignedOut => 'signedOut' in record;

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
   * The coordinator of `policy`'s accounts in `secrets`, with its own lock.
   * Refresh tokens may rotate on use, so every caller of one store's
   * accounts must hold the one coordinator made for it
   * (`SubscriptionAccounts`).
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
  /** Held across every read-then-write of the records. */
  private readonly lock: Semaphore.Semaphore;
  private readonly decodeRecord: (
    raw: string,
  ) => Result.Result<S | SignedOut, Schema.SchemaError>;
  /** The key prefix of the account records. */
  private readonly accountPrefix: string;
  /** The key that names the active account. */
  private readonly activeKey: string;

  private constructor(
    secrets: CredentialStore,
    policy: SubscriptionOAuthPolicy<S>,
    lock: Semaphore.Semaphore,
  ) {
    this.secrets = secrets;
    this.policy = policy;
    this.lock = lock;
    this.decodeRecord = Schema.decodeUnknownResult(
      Schema.fromJsonString(
        Schema.Union([policy.sessionSchema, SignedOutSchema]),
      ),
    );
    this.accountPrefix = `${policy.secretKey}.account.`;
    this.activeKey = `${policy.secretKey}.active`;
  }

  // Bound: a caller hands a sign-in around apart from its account.
  readonly signIn: SubscriptionCoordinator<S>['signIn'] = (show, account) => {
    const { signIn, displayName } = this.policy;
    return Effect.flatMap(
      // An account that is not stored fails before anything is shown.
      account === undefined ? Effect.undefined : this.target(account),
      (target) =>
        signIn.kind === 'browser'
          ? loginWithLoopback({
              loopback: { ...signIn, displayName },
              authorize: (port) =>
                this.buildAuthorizeRequest(signIn, port, target),
              exchange: (request, callback) =>
                this.loginWithCode(signIn, request, callback, account),
              openBrowser: show.browser,
            })
          : signIn.grant(show.device).pipe(
              Effect.mapError((error) =>
                error._tag === 'SubscriptionOAuthError'
                  ? error
                  : grantFailure(error),
              ),
              // The store is uninterruptible once it starts, so an approved
              // grant is kept whoever stops waiting.
              Effect.flatMap((tokens) =>
                this.storeTokens(tokens, undefined, account),
              ),
            ),
    );
  };

  private recordKey(account: string): string {
    return `${this.accountPrefix}${account}`;
  }

  /** The key that names the refresh token of `account` the provider refused. */
  private refusedKey(account: string): string {
    return `${this.policy.secretKey}.refused.${account}`;
  }

  private forget(account: string) {
    return Effect.andThen(
      this.secrets.delete(this.recordKey(account)),
      this.secrets.delete(this.refusedKey(account)),
    );
  }

  /**
   * `account`'s record, or undefined when none is stored; a session whose
   * refresh token was refused reads as signed out. A record that does
   * not parse is not "never signed in": it fails `fatal`, so the caller asks
   * for a fresh sign-in, which overwrites it.
   */
  private readonly loadRecord = Effect.fn(
    'SubscriptionOAuthCoordinator.loadRecord',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    account: string,
  ): Effect.fn.Return<S | SignedOut | undefined, SubscriptionFailure> {
    const raw = yield* this.secrets.get(this.recordKey(account));
    if (!raw) return undefined;
    const parsed = this.decodeRecord(raw);
    if (Result.isSuccess(parsed)) {
      const record = parsed.success;
      if (isSignedOut(record)) return record;
      const refused = yield* this.secrets.get(this.refusedKey(account));
      return refused === digest(record.refreshToken)
        ? signedOut(record)
        : record;
    }
    return yield* new SubscriptionOAuthError({
      message: `The stored ${this.policy.displayName} account is unreadable; sign in again: ${toErrorMessage(parsed.failure)}`,
      kind: 'fatal',
    });
  });

  private noSuchAccount(): SubscriptionOAuthError {
    return new SubscriptionOAuthError({
      message: `No such ${this.policy.displayName} account on this machine. Add the account instead.`,
      kind: 'config',
    });
  }

  /** The stored account a sign-in again or a switch names. */
  private readonly target = Effect.fn('SubscriptionOAuthCoordinator.target')(
    function* (this: SubscriptionOAuthCoordinator<S>, account: string) {
      const record = yield* this.loadRecord(account);
      if (record === undefined) return yield* this.noSuchAccount();
      return record;
    },
  );

  /** Every stored account, by email, then key. An unreadable record is
   *  listed as signed out, and the reason logged. */
  private readonly listAccounts = Effect.fn(
    'SubscriptionOAuthCoordinator.listAccounts',
  )(function* (this: SubscriptionOAuthCoordinator<S>) {
    const keys = (yield* this.secrets.listStoredKeys()).flatMap((name) =>
      name.startsWith(this.accountPrefix)
        ? [name.slice(this.accountPrefix.length)]
        : [],
    );
    const accounts = yield* Effect.forEach(keys, (key) =>
      this.loadRecord(key).pipe(
        Effect.map(
          (record): SubscriptionAccountStatus | undefined =>
            record && {
              key,
              email: record.email,
              accountId: record.accountId,
              signedIn: !isSignedOut(record),
            },
        ),
        Effect.catchTag('SubscriptionOAuthError', (error) => {
          const unreadable: SubscriptionAccountStatus = {
            key,
            signedIn: false,
          };
          return Effect.as(
            Effect.logWarning(
              `${this.recordKey(key)}: listed as signed out: ${error.message}`,
            ),
            unreadable,
          );
        }),
      ),
    );
    return accounts
      .filter((account) => account !== undefined)
      .toSorted(
        (a, b) =>
          (a.email ?? '').localeCompare(b.email ?? '') ||
          a.key.localeCompare(b.key),
      );
  });

  /** The accounts stored, and the active one. */
  getStatus(): Effect.Effect<SubscriptionSessionStatus, SubscriptionFailure> {
    return Effect.gen({ self: this }, function* () {
      const accounts = yield* this.listAccounts();
      const active = yield* this.secrets.get(this.activeKey);
      return {
        accounts,
        active: accounts.find((account) => account.key === active),
      };
    });
  }

  /** The PKCE authorize request for a loopback callback on `port`: a sign-in
   *  again to `target` goes through the client it registered. */
  private readonly buildAuthorizeRequest = Effect.fn(
    'SubscriptionOAuthCoordinator.buildAuthorizeRequest',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    browser: BrowserSignIn,
    port: number,
    target: S | SignedOut | undefined,
  ) {
    const clientId = target?.clientId ?? this.policy.tokenEndpoint.clientId;
    const params = yield* browser.registration(
      this.secrets,
      target?.clientId === undefined ? undefined : target,
    );
    return authorizeRequest(browser, port, { clientId, params });
  });

  /** Whether `session` needs a refresh at `now`, a `Clock` reading. */
  private isExpiringSoon(session: S, now: number): boolean {
    return now + REFRESH_BUFFER_MS >= session.expiresAtMs;
  }

  readonly getFreshSession = (account?: string) =>
    this.freshSession(account, undefined);

  /**
   * The provider rejected `token` early (revoked, or expired server-side):
   * refresh while `account`'s session still holds it, so calls that sent one
   * token rotate it once. A fatal refresh signs the account out.
   */
  refreshRejected(
    account: string,
    token: string,
  ): Effect.Effect<void, SubscriptionFailure, HttpClient.HttpClient> {
    return Effect.asVoid(this.freshSession(account, token));
  }

  private store(account: string, record: S | SignedOut) {
    return this.secrets.set(this.recordKey(account), JSON.stringify(record));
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
            tokenExpiry(tokens, now),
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

  readonly switchTo = Effect.fn('SubscriptionOAuthCoordinator.switchTo')(
    function* (this: SubscriptionOAuthCoordinator<S>, account: string) {
      yield* this.lock.withPermit(
        Effect.gen({ self: this }, function* () {
          const record = yield* this.target(account);
          if (isSignedOut(record))
            return yield* new SubscriptionOAuthError({
              message: `Sign in to ${record.email ?? `this ${this.policy.displayName} account`} again before using it.`,
              kind: 'expired',
            });
          yield* Effect.uninterruptible(
            this.secrets.set(this.activeKey, account),
          );
        }),
      );
    },
  );

  /** Revoke `session` at the provider before sign-out deletes its tokens. */
  private endSession(session: S) {
    const { displayName, endElsewhere, tokenEndpoint } = this.policy;
    return revokeRefreshToken(
      tokenEndpoint,
      session.refreshToken,
      session.clientId ?? tokenEndpoint.clientId,
    ).pipe(
      Effect.mapError(
        (cause) =>
          new SubscriptionOAuthError({
            message: [
              `Signed out of ${displayName} on this machine, but the provider did not confirm that the session was revoked (${cause.message}).`,
              ...(endElsewhere === undefined ? [] : [endElsewhere]),
            ].join(' '),
            kind: 'transient',
            cause,
          }),
      ),
    );
  }

  /** End `account`'s session at the provider, then keep it as signed out
   *  either way; a failed end is reported after, and an unreadable record
   *  (which cannot be ended) is deleted with a warning. Under the lock, after
   *  any refresh in flight, so the token ended is the one a refresh rotated
   *  to, not the one it replaced. */
  readonly signOut = Effect.fn('SubscriptionOAuthCoordinator.signOut')(
    function* (this: SubscriptionOAuthCoordinator<S>, account: string) {
      const ended = yield* this.lock.withPermit(
        Effect.gen({ self: this }, function* () {
          const record = yield* this.loadRecord(account).pipe(
            // An unreadable record can't be ended at the provider, but the
            // sign-out still deletes it; say what was left undone.
            Effect.catchTag('SubscriptionOAuthError', (error) =>
              Effect.as(
                Effect.logWarning(
                  `${this.recordKey(account)}: signed out locally; the provider session was not ended because the stored account is unreadable`,
                ).pipe(Effect.annotateLogs({ data: error.message })),
                null,
              ),
            ),
          );
          if (record === undefined) return yield* this.noSuchAccount();
          const session =
            record === null || isSignedOut(record) ? null : record;
          const ended = yield* Effect.exit(
            session ? this.endSession(session) : Effect.void,
          );
          yield* Effect.uninterruptible(
            Effect.andThen(
              record === null
                ? this.forget(account)
                : this.store(account, signedOut(record)),
              this.handOver(account),
            ),
          );
          return ended;
        }),
      );
      if (Exit.isFailure(ended)) return yield* Effect.failCause(ended.cause);
    },
  );

  readonly remove = Effect.fn('SubscriptionOAuthCoordinator.remove')(function* (
    this: SubscriptionOAuthCoordinator<S>,
    account: string,
  ) {
    yield* this.lock.withPermit(
      Effect.gen({ self: this }, function* () {
        // An unreadable record is listed as signed out, so it can be
        // removed; only a readable signed-in session signs out first.
        const record = yield* this.loadRecord(account).pipe(
          Effect.catchTag('SubscriptionOAuthError', () => Effect.succeed(null)),
        );
        if (record === undefined) return yield* this.noSuchAccount();
        if (record !== null && !isSignedOut(record))
          return yield* new SubscriptionOAuthError({
            message: `Sign out of ${record.email ?? `this ${this.policy.displayName} account`} before removing it.`,
            kind: 'config',
          });
        yield* Effect.uninterruptible(
          Effect.andThen(this.forget(account), this.handOver(account)),
        );
      }),
    );
  });

  /** When `account` was the active one, make the first other account still
   *  signed in active; with none, no account is active, so the person who
   *  signed out or removed it is no longer billed through the plan. A
   *  session the provider ended does not come here: its account stays
   *  active and its work asks for a sign-in. */
  private readonly handOver = Effect.fn(
    'SubscriptionOAuthCoordinator.handOver',
  )(function* (this: SubscriptionOAuthCoordinator<S>, account: string) {
    if ((yield* this.secrets.get(this.activeKey)) !== account) return;
    const next = (yield* this.listAccounts()).find(
      (other) => other.key !== account && other.signedIn,
    );
    yield* next
      ? this.secrets.set(this.activeKey, next.key)
      : this.secrets.delete(this.activeKey);
  });

  /**
   * Persist tokens from a completed grant as their account's session, and
   * make it the active account, after any refresh in flight. With
   * `expected`, a sign-in again to that account: a grant for any other is
   * rejected and nothing is stored.
   */
  private readonly storeTokens = Effect.fn(
    'SubscriptionOAuthCoordinator.storeTokens',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    tokens: SubscriptionTokenResponse,
    clientId: string | undefined,
    expected: string | undefined,
  ): Effect.fn.Return<SubscriptionAccountSession<S>, SubscriptionFailure> {
    const identity = this.policy.accountOf(tokens);
    if (identity === undefined)
      return yield* new SubscriptionOAuthError({
        message: `${this.policy.displayName} sign-in did not say which account it signed in to. Sign in again.`,
        kind: 'config',
      });
    const account = digest(identity);
    if (expected !== undefined && account !== expected)
      return yield* new SubscriptionOAuthError({
        message: `That sign-in was to another ${this.policy.displayName} account. To use it, add it as another account.`,
        kind: 'config',
      });
    const session = yield* this.buildSession(tokens, undefined, clientId);
    yield* this.lock.withPermit(
      Effect.uninterruptible(
        Effect.andThen(
          this.store(account, session),
          this.secrets.set(this.activeKey, account),
        ),
      ),
    );
    return { ...session, account };
  });

  /**
   * The code exchange, yielded by the loopback login so its interruption
   * reaches the exchange and the store. A registering attempt takes the
   * client the callback names; any other rejects a callback that names a
   * client but its own.
   */
  private readonly loginWithCode = Effect.fn(
    'SubscriptionOAuthCoordinator.loginWithCode',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    browser: BrowserSignIn,
    request: SubscriptionAuthorizeRequest,
    callback: SubscriptionCallback,
    expected: string | undefined,
  ) {
    const registering = request.clientId === this.policy.tokenEndpoint.clientId;
    const clientId = registering ? callback.clientId : request.clientId;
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
    yield* browser.acceptGrant(tokens, { ...request, clientId });
    return yield* this.storeTokens(tokens, clientId, expected);
  });

  /**
   * `account`'s session (the active account's when omitted), refreshed when
   * expiring soon or when it still holds `rejected`. Under the lock, so a
   * caller that waited for another's refresh finds the refreshed session and
   * refreshes nothing. The exchange and the store are one uninterruptible
   * step: a provider that rotates a single-use refresh token on the exchange
   * must see the new one stored, whoever stops waiting; the token request
   * carries its own deadline. A refresh that failed in passing leaves a
   * session that has not expired in use.
   */
  private readonly freshSession = Effect.fn(
    'SubscriptionOAuthCoordinator.freshSession',
  )(function* (
    this: SubscriptionOAuthCoordinator<S>,
    requested: string | undefined,
    rejected: string | undefined,
  ): Effect.fn.Return<
    SubscriptionAccountSession<S>,
    SubscriptionFailure,
    HttpClient.HttpClient
  > {
    return yield* this.lock.withPermit(
      Effect.gen({ self: this }, function* () {
        const { displayName } = this.policy;
        const account = requested ?? (yield* this.secrets.get(this.activeKey));
        const record =
          account === undefined ? undefined : yield* this.loadRecord(account);
        if (account === undefined || record === undefined)
          return yield* new SubscriptionOAuthError({
            message: `Not signed in with ${displayName}. Run sign-in first.`,
            kind: 'expired',
          });
        if (isSignedOut(record))
          return yield* new SubscriptionOAuthError({
            message: `${record.email ?? `The ${displayName} account`} is signed out. Sign in again.`,
            kind: 'expired',
          });
        const usable = record.accessToken !== rejected;
        const session =
          usable && !this.isExpiringSoon(record, yield* Clock.currentTimeMillis)
            ? record
            : yield* Effect.uninterruptible(this.refresh(account, record)).pipe(
                Effect.catchTag('SubscriptionOAuthError', (error) =>
                  Effect.gen(function* () {
                    const now = yield* Clock.currentTimeMillis;
                    if (
                      !usable ||
                      error.kind !== 'transient' ||
                      now >= record.expiresAtMs
                    )
                      return yield* error;
                    yield* Effect.logWarning(
                      `Could not refresh the ${displayName} session; using it until it expires: ${error.message}`,
                    );
                    return record;
                  }),
                ),
              );
        return { ...session, account };
      }),
    );
  });

  /**
   * Exchange `previous`'s refresh token and store the session it buys.
   *
   * The lock holds the record unchanged against this process only. The
   * credential file is shared by every host, so a fatal refusal can mean
   * another process spent the token first, and is about to store the session
   * it bought. This call waits a moment for that session and adopts it. With
   * none, the refusal is recorded against the token, never over the
   * account's session: the account stays listed and active, as signed out,
   * and its work stops until the person signs in again, rather than billing
   * another account.
   */
  private readonly refresh = Effect.fn('SubscriptionOAuthCoordinator.refresh')(
    function* (
      this: SubscriptionOAuthCoordinator<S>,
      account: string,
      previous: S,
    ) {
      const exchange = yield* Effect.result(
        refreshOAuthTokens(
          this.policy.tokenEndpoint,
          previous.refreshToken,
          previous.clientId ?? this.policy.tokenEndpoint.clientId,
        ),
      );
      if (Result.isFailure(exchange)) {
        const error = grantFailure(exchange.failure);
        if (error.kind !== 'fatal') return yield* error;
        const stored = yield* this.loadRecord(account).pipe(
          Effect.repeat({
            ...ADOPTION_WAIT,
            while: (record) =>
              record !== undefined &&
              !isSignedOut(record) &&
              record.refreshToken === previous.refreshToken,
          }),
        );
        if (stored === undefined || isSignedOut(stored)) return yield* error;
        if (stored.refreshToken !== previous.refreshToken) return stored;
        yield* this.secrets.set(
          this.refusedKey(account),
          digest(previous.refreshToken),
        );
        return yield* error;
      }
      const session = yield* this.buildSession(exchange.success, previous);
      yield* this.store(account, session);
      return session;
    },
  );
}
