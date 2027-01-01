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
 * {@link SubscriptionOAuthPolicy}; the coordinator owns one lock around every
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
import { hash, randomBytes } from 'node:crypto';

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
import { SubscriptionOAuthError } from './subscriptionOAuthError.js';
import type {
  CredentialStore,
  SecretsFailed,
} from '../providers/credentials.js';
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
  email: record.email,
  accountId: record.accountId,
  clientId: record.clientId,
});

/** 32 random bytes, base64url (no padding). */
const randomToken = (): string => randomBytes(32).toString('base64url');

/** A short name for `text` that does not give it away. */
const digest = (text: string): string =>
  hash('sha256', text, 'hex').slice(0, 16);

const isSignedOut = (
  record: SubscriptionSession | SignedOut,
): record is SignedOut => 'signedOut' in record;

/**
 * The {@link SubscriptionCoordinator} of `policy`'s accounts in `secrets`,
 * with its own lock. Refresh tokens may rotate on use, so every caller of one
 * store's accounts must hold the one coordinator made for it
 * (`SubscriptionAccounts`).
 */
const make = Effect.fnUntraced(function* <S extends SubscriptionSession>(
  secrets: CredentialStore,
  policy: SubscriptionOAuthPolicy<S>,
): Effect.fn.Return<SubscriptionCoordinator<S>> {
  const { secretKey, displayName, tokenEndpoint } = policy;
  /** Held across every read-then-write of the records. */
  const lock = yield* Semaphore.make(1);
  const decodeRecord = Schema.decodeUnknownResult(
    Schema.fromJsonString(
      Schema.Union([policy.sessionSchema, SignedOutSchema]),
    ),
  );
  /** The key prefix of the account records. */
  const accountPrefix = `${secretKey}.account.`;
  /** The key that names the active account. */
  const activeKey = `${secretKey}.active`;
  const recordKey = (account: string) => `${accountPrefix}${account}`;
  /** The key that names the refresh token of `account` the provider refused. */
  const refusedKey = (account: string) => `${secretKey}.refused.${account}`;

  const store = (account: string, record: S | SignedOut) =>
    secrets.set(recordKey(account), JSON.stringify(record));
  const forget = (account: string) =>
    Effect.andThen(
      secrets.delete(recordKey(account)),
      secrets.delete(refusedKey(account)),
    );

  /**
   * `account`'s record, or undefined when none is stored; a session whose
   * refresh token was refused reads as signed out. A record that does
   * not parse is not "never signed in": it fails `fatal`, so the caller asks
   * for a fresh sign-in, which overwrites it.
   */
  const loadRecord = Effect.fn('SubscriptionOAuthCoordinator.loadRecord')(
    function* (
      account: string,
    ): Effect.fn.Return<S | SignedOut | undefined, SubscriptionFailure> {
      const raw = yield* secrets.get(recordKey(account));
      if (!raw) return undefined;
      const parsed = decodeRecord(raw);
      if (Result.isFailure(parsed))
        return yield* new SubscriptionOAuthError({
          message: `The stored ${displayName} account is unreadable; sign in again: ${toErrorMessage(parsed.failure)}`,
          kind: 'fatal',
        });
      const record = parsed.success;
      if (isSignedOut(record)) return record;
      const refused = yield* secrets.get(refusedKey(account));
      return refused === digest(record.refreshToken)
        ? signedOut(record)
        : record;
    },
  );

  const noSuchAccount = () =>
    new SubscriptionOAuthError({
      message: `No such ${displayName} account on this machine. Add the account instead.`,
      kind: 'config',
    });

  /** The stored account a sign-in again or a switch names. */
  const target = Effect.fnUntraced(function* (account: string) {
    return (yield* loadRecord(account)) ?? (yield* noSuchAccount());
  });

  /** Every stored account, by email, then key. An unreadable record is
   *  listed as signed out, and the reason logged. */
  const listAccounts = Effect.fn('SubscriptionOAuthCoordinator.listAccounts')(
    function* () {
      const keys = (yield* secrets.listStoredKeys()).flatMap((name) =>
        name.startsWith(accountPrefix)
          ? [name.slice(accountPrefix.length)]
          : [],
      );
      const accounts = yield* Effect.forEach(
        keys,
        (
          key,
        ): Effect.Effect<
          SubscriptionAccountStatus | undefined,
          SecretsFailed
        > =>
          loadRecord(key).pipe(
            Effect.map(
              (record) =>
                record && {
                  key,
                  email: record.email,
                  accountId: record.accountId,
                  signedIn: !isSignedOut(record),
                },
            ),
            Effect.catchTag('SubscriptionOAuthError', (error) =>
              Effect.as(
                Effect.logWarning(
                  `${recordKey(key)}: listed as signed out: ${error.message}`,
                ),
                { key, signedIn: false },
              ),
            ),
          ),
      );
      return accounts
        .filter((account) => account !== undefined)
        .toSorted(
          (a, b) =>
            (a.email ?? '').localeCompare(b.email ?? '') ||
            a.key.localeCompare(b.key),
        );
    },
  );

  /** When `account` was the active one, make the first other account still
   *  signed in active; with none, no account is active, so the person who
   *  signed out or removed it is no longer billed through the plan. A
   *  session the provider ended does not come here: its account stays
   *  active and its work asks for a sign-in. */
  const handOver = Effect.fnUntraced(function* (account: string) {
    if ((yield* secrets.get(activeKey)) !== account) return;
    const next = (yield* listAccounts()).find(
      (other) => other.key !== account && other.signedIn,
    );
    yield* next ? secrets.set(activeKey, next.key) : secrets.delete(activeKey);
  });

  const buildSession = Effect.fnUntraced(function* (
    tokens: SubscriptionTokenResponse,
    previous: S | undefined,
    clientId: string | undefined,
  ) {
    const refreshToken = tokens.refresh_token ?? previous?.refreshToken;
    if (!refreshToken)
      return yield* new SubscriptionOAuthError({
        message: 'OAuth response did not include a refresh token.',
        kind: 'config',
      });
    const session = policy.buildSession(
      tokens,
      refreshToken,
      tokenExpiry(tokens, yield* Clock.currentTimeMillis),
      previous,
    );
    return clientId === undefined ? session : { ...session, clientId };
  });

  /**
   * Persist tokens from a completed grant as their account's session, and
   * make it the active account, after any refresh in flight. With
   * `expected`, a sign-in again to that account: a grant for any other is
   * rejected and nothing is stored.
   */
  const storeTokens = Effect.fn('SubscriptionOAuthCoordinator.storeTokens')(
    function* (
      tokens: SubscriptionTokenResponse,
      clientId: string | undefined,
      expected: string | undefined,
    ): Effect.fn.Return<SubscriptionAccountSession<S>, SubscriptionFailure> {
      const identity = policy.accountOf(tokens);
      if (identity === undefined)
        return yield* new SubscriptionOAuthError({
          message: `${displayName} sign-in did not say which account it signed in to. Sign in again.`,
          kind: 'config',
        });
      const account = digest(identity);
      if (expected !== undefined && account !== expected)
        return yield* new SubscriptionOAuthError({
          message: `That sign-in was to another ${displayName} account. To use it, add it as another account.`,
          kind: 'config',
        });
      const session = yield* buildSession(tokens, undefined, clientId);
      yield* lock.withPermit(
        Effect.uninterruptible(
          Effect.andThen(
            store(account, session),
            secrets.set(activeKey, account),
          ),
        ),
      );
      return { ...session, account };
    },
  );

  /**
   * The code exchange, yielded by the loopback login so its interruption
   * reaches the exchange and the store. A registering attempt takes the
   * client the callback names; any other rejects a callback that names a
   * client but its own.
   */
  const loginWithCode = Effect.fn('SubscriptionOAuthCoordinator.loginWithCode')(
    function* (
      browser: BrowserSignIn,
      request: SubscriptionAuthorizeRequest,
      callback: SubscriptionCallback,
      expected: string | undefined,
    ) {
      const registering = request.clientId === tokenEndpoint.clientId;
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
      const tokens = yield* exchangeAuthorizationCode(tokenEndpoint, {
        code: callback.code,
        verifier: request.verifier,
        redirectUri: request.redirectUri,
        clientId,
      });
      yield* browser.acceptGrant(tokens, { ...request, clientId });
      return yield* storeTokens(tokens, clientId, expected);
    },
  );

  /** The PKCE (RFC 7636) authorize request for a loopback callback on `port`:
   *  a sign-in again to `stored` goes through the client it registered. CSRF
   *  is covered by `state` on the callback, and the policy checks the ID token
   *  against the `nonce`. */
  const buildAuthorizeRequest = Effect.fnUntraced(function* (
    browser: BrowserSignIn,
    port: number,
    stored: S | SignedOut | undefined,
  ): Effect.fn.Return<SubscriptionAuthorizeRequest, SubscriptionFailure> {
    const params = yield* browser.registration(
      secrets,
      stored?.clientId === undefined ? undefined : stored,
    );
    const clientId = stored?.clientId ?? tokenEndpoint.clientId;
    const verifier = randomToken();
    const state = randomToken();
    const nonce = randomToken();
    const redirectUri = `http://127.0.0.1:${port}${browser.callbackPath}`;
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: browser.scope,
      code_challenge: hash('sha256', verifier, 'base64url'),
      code_challenge_method: 'S256',
      ...browser.params,
      ...params,
      nonce,
      state,
    });
    const url = `${browser.url}?${query}`;
    return { url, verifier, state, nonce, redirectUri, clientId };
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
  const refresh = Effect.fn('SubscriptionOAuthCoordinator.refresh')(function* (
    account: string,
    previous: S,
  ) {
    const exchange = yield* Effect.result(
      refreshOAuthTokens(
        tokenEndpoint,
        previous.refreshToken,
        previous.clientId ?? tokenEndpoint.clientId,
      ),
    );
    if (Result.isFailure(exchange)) {
      const error = exchange.failure;
      if (error.kind !== 'fatal') return yield* error;
      const stored = yield* loadRecord(account).pipe(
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
      yield* secrets.set(refusedKey(account), digest(previous.refreshToken));
      return yield* error;
    }
    const session = yield* buildSession(
      exchange.success,
      previous,
      previous.clientId,
    );
    yield* store(account, session);
    return session;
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
  const freshSession = Effect.fn('SubscriptionOAuthCoordinator.freshSession')(
    function* (
      requested: string | undefined,
      rejected: string | undefined,
    ): Effect.fn.Return<
      SubscriptionAccountSession<S>,
      SubscriptionFailure,
      HttpClient.HttpClient
    > {
      const account = requested ?? (yield* secrets.get(activeKey));
      const record =
        account === undefined ? undefined : yield* loadRecord(account);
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
      const expiring =
        (yield* Clock.currentTimeMillis) + REFRESH_BUFFER_MS >=
        record.expiresAtMs;
      if (usable && !expiring) return { ...record, account };
      const session = yield* Effect.uninterruptible(
        refresh(account, record),
      ).pipe(
        Effect.catchTag(
          'SubscriptionOAuthError',
          Effect.fnUntraced(function* (error) {
            if (
              !usable ||
              error.kind !== 'transient' ||
              (yield* Clock.currentTimeMillis) >= record.expiresAtMs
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
    },
    (locked) => lock.withPermit(locked),
  );

  /** Revoke `session` at the provider before sign-out deletes its tokens. */
  const endSession = (session: S) =>
    revokeRefreshToken(
      tokenEndpoint,
      session.refreshToken,
      session.clientId ?? tokenEndpoint.clientId,
    ).pipe(
      Effect.mapError(
        (cause) =>
          new SubscriptionOAuthError({
            message: [
              `Signed out of ${displayName} on this machine, but the provider did not confirm that the session was revoked (${cause.message}).`,
              ...(policy.endElsewhere === undefined
                ? []
                : [policy.endElsewhere]),
            ].join(' '),
            kind: 'transient',
            cause,
          }),
      ),
    );

  return {
    signIn: (show, account) =>
      Effect.flatMap(
        // An account that is not stored fails before anything is shown.
        account === undefined ? Effect.undefined : target(account),
        (stored) => {
          const { signIn } = policy;
          return signIn.kind === 'browser'
            ? loginWithLoopback({
                loopback: { ...signIn, displayName },
                authorize: (port) =>
                  buildAuthorizeRequest(signIn, port, stored),
                exchange: (request, callback) =>
                  loginWithCode(signIn, request, callback, account),
                openBrowser: show.browser,
              })
            : signIn.grant(show.device).pipe(
                // The store is uninterruptible once it starts, so an approved
                // grant is kept whoever stops waiting.
                Effect.flatMap((tokens) =>
                  storeTokens(tokens, undefined, account),
                ),
              );
        },
      ),
    getStatus: () =>
      Effect.gen(function* () {
        const accounts = yield* listAccounts();
        const active = yield* secrets.get(activeKey);
        return {
          accounts,
          active: accounts.find((account) => account.key === active),
        };
      }),
    getFreshSession: (account) => freshSession(account, undefined),
    // Refreshes only while the session still holds the rejected token, so
    // calls that sent one token rotate it once. A fatal refresh signs the
    // account out.
    refreshRejected: (account, token) =>
      Effect.asVoid(freshSession(account, token)),
    switchTo: Effect.fn('SubscriptionOAuthCoordinator.switchTo')(
      function* (account: string) {
        const record = yield* target(account);
        if (isSignedOut(record))
          return yield* new SubscriptionOAuthError({
            message: `Sign in to ${record.email ?? `this ${displayName} account`} again before using it.`,
            kind: 'expired',
          });
        yield* Effect.uninterruptible(secrets.set(activeKey, account));
      },
      (locked) => lock.withPermit(locked),
    ),
    // A failed end is reported after the local sign-out, and an unreadable
    // record (which cannot be ended) is deleted with a warning. Under the
    // lock, after any refresh in flight, so the token ended is the one a
    // refresh rotated to, not the one it replaced.
    signOut: Effect.fn('SubscriptionOAuthCoordinator.signOut')(
      function* (account: string) {
        const record = yield* loadRecord(account).pipe(
          Effect.catchTag('SubscriptionOAuthError', (error) =>
            Effect.as(
              Effect.logWarning(
                `${recordKey(account)}: signed out locally; the provider session was not ended because the stored account is unreadable`,
              ).pipe(Effect.annotateLogs({ data: error.message })),
              null,
            ),
          ),
        );
        if (record === undefined) return yield* noSuchAccount();
        const ended = yield* Effect.exit(
          record === null || isSignedOut(record)
            ? Effect.void
            : endSession(record),
        );
        yield* Effect.uninterruptible(
          Effect.andThen(
            record === null
              ? forget(account)
              : store(account, signedOut(record)),
            handOver(account),
          ),
        );
        if (Exit.isFailure(ended)) return yield* Effect.failCause(ended.cause);
      },
      (locked) => lock.withPermit(locked),
    ),
    remove: Effect.fn('SubscriptionOAuthCoordinator.remove')(
      function* (account: string) {
        // An unreadable record is listed as signed out, so it can be
        // removed; only a readable signed-in session signs out first.
        const record = yield* loadRecord(account).pipe(
          Effect.catchTag('SubscriptionOAuthError', () => Effect.succeed(null)),
        );
        if (record === undefined) return yield* noSuchAccount();
        if (record !== null && !isSignedOut(record))
          return yield* new SubscriptionOAuthError({
            message: `Sign out of ${record.email ?? `this ${displayName} account`} before removing it.`,
            kind: 'config',
          });
        yield* Effect.uninterruptible(
          Effect.andThen(forget(account), handOver(account)),
        );
      },
      (locked) => lock.withPermit(locked),
    ),
  } satisfies SubscriptionCoordinator<S>;
});

/** The {@link SubscriptionCoordinator} over a provider's policy. */
export const SubscriptionOAuthCoordinator = Object.freeze({ make });
