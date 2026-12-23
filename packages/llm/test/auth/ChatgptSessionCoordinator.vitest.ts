// Node imports
import { hash } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';

// Third-party imports
import { it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Logger } from 'effect';
import { TestClock } from 'effect/testing';
import { FetchHttpClient } from 'effect/http';
import { describe, expect, vi } from 'vitest';

// Local imports
import type {
  ChatgptSession,
  SubscriptionCoordinator,
} from '@texra-ai/llm/node';
import { chatgptPolicy } from '../../src/oauth/chatgpt/chatgptProvider.js';
import { SubscriptionOAuthCoordinator } from '../../src/oauth/SubscriptionOAuthCoordinator.js';
import type { SubscriptionTokenResponse } from '../../src/oauth/subscriptionCoordinator.js';
import type { CredentialStore } from '@texra-ai/llm';
import type { HttpClient } from 'effect/http';

// The coordinator reads `Clock` for the expiry decision, which `it.effect`
// serves from a TestClock that starts at epoch zero; every session below is
// placed relative to it, far from the 5-minute refresh buffer's edge.
const NOW = 0;
const FIVE_MIN = 5 * 60 * 1000;

const NO_PROMPTS = {
  browser: () => Effect.void,
  device: () => Effect.void,
};

/** The subject and workspace every grant below names, and the key its
 *  account is stored under. */
const SUBJECT = 'user-1';
const WORKSPACE = 'acct-0';
const ACCOUNT = hash('sha256', `${SUBJECT} ${WORKSPACE}`, 'hex').slice(0, 16);
const RECORD = `auth.chatgpt.account.${ACCOUNT}`;
const ACTIVE = 'auth.chatgpt.active';

/** An unsigned ID token for `claims`; the coordinator reads, and the device
 *  sign-in never verifies, its claims. */
const idToken = (claims: Record<string, unknown>) =>
  ['{"alg":"none"}', JSON.stringify(claims), '']
    .map((part) => Buffer.from(part).toString('base64url'))
    .join('.');

/** The secret store the ChatGPT coordinator binds, holding `initial` as the
 *  active account's session. */
function memoryStorage(initial?: ChatgptSession): CredentialStore & {
  peek: () => unknown;
} {
  const values = new Map<string, string>(
    initial
      ? [
          [RECORD, JSON.stringify(initial)],
          [ACTIVE, ACCOUNT],
        ]
      : [],
  );
  return {
    get: (name) => Effect.sync(() => values.get(name)),
    set: (name, v) =>
      Effect.sync(() => {
        values.set(name, v);
      }),
    delete: (name) =>
      Effect.sync(() => {
        values.delete(name);
      }),
    listStoredKeys: () => Effect.sync(() => [...values.keys()]),
    peek: () => {
      const value = values.get(RECORD);
      return value === undefined ? undefined : JSON.parse(value);
    },
  };
}

function session(overrides: Partial<ChatgptSession> = {}): ChatgptSession {
  return {
    accessToken: 'access-0',
    refreshToken: 'refresh-0',
    expiresAtMs: NOW + 60 * 60 * 1000,
    accountId: 'acct-0',
    email: 'user@example.com',
    ...overrides,
  };
}

function expiredSession(): ChatgptSession {
  return session({ expiresAtMs: NOW - 1 });
}

function tokenResponse(
  overrides: Partial<SubscriptionTokenResponse> = {},
): SubscriptionTokenResponse {
  return {
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    id_token: idToken({
      sub: SUBJECT,
      chatgpt_account_id: WORKSPACE,
      email: 'user@example.com',
    }),
    expires_in: 3600,
    ...overrides,
  };
}

/** The token endpoint's answer to a revoked refresh token. */
const revoked = () =>
  Response.json({ error: 'invalid_grant' }, { status: 401 });

/** One token-endpoint grant, as the test answers it. */
type Grant = () => Promise<Response>;

/** The grants the current test's token endpoint answers. */
let grants: {
  refreshTokens?: Grant;
} = {};

/**
 * The OAuth token endpoint, behind the `FetchHttpClient.Fetch` reference: the
 * coordinator posts its form grants here, and each goes to the current test's
 * handler for its `grant_type`.
 */
const tokenEndpoint: typeof fetch = async (_input, init) => {
  const form = new URLSearchParams(String(init?.body));
  // Sign-out revokes the refresh token first; revocation answers an empty 200.
  if (form.get('token_type_hint') === 'refresh_token')
    return new Response(null, { status: 200 });
  const grantType = form.get('grant_type');
  if (grantType === 'refresh_token' && grants.refreshTokens) {
    return grants.refreshTokens();
  }
  throw new Error(`Unexpected grant: ${grantType}`);
};

const withHttp = <A>(
  program: Effect.Effect<A, unknown, HttpClient.HttpClient>,
): Effect.Effect<A, unknown> =>
  program.pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FetchHttpClient.Fetch, tokenEndpoint),
  );

/**
 * Start a coordinator program on its own fiber, synchronously:
 * these interleavings need the fiber waiting (or queued) before the test's next
 * statement runs.
 */
const forkNow = <A>(
  program: Effect.Effect<A, unknown, HttpClient.HttpClient>,
) => Effect.forkChild(withHttp(program), { startImmediately: true });

/**
 * A refresh grant that parks until the test resolves `pending` with the
 * endpoint's response. `refreshStarted` completes once the grant has been
 * posted, so the test's next step is ordered after it.
 */
function parkedRefresh() {
  const pending = Promise.withResolvers<Response>();
  const started = Deferred.makeUnsafe<void>();
  const refreshTokens = vi.fn(() => {
    Deferred.doneUnsafe(started, Effect.void);
    return pending.promise;
  });
  return { pending, refreshTokens, refreshStarted: Deferred.await(started) };
}

/** `program`, while the clock passes the moment a refused refresh waits for
 *  the session of another process. */
const throughAdoptionWait = <A, E>(program: Effect.Effect<A, E>) =>
  Effect.raceFirst(
    program,
    TestClock.adjust('200 millis').pipe(
      // The refused exchange itself takes real turns of the event loop.
      Effect.andThen(Effect.promise(() => setImmediate())),
      Effect.forever,
    ),
  );

/** The typed failure of a fiber the test started with {@link forkNow}. */
const joinFailure = <A>(fiber: Fiber.Fiber<A, unknown>) =>
  Effect.flip(Fiber.join(fiber));

/**
 * The ChatGPT coordinator over `storage`, with the token endpoint answering
 * the given grants (an unlisted grant fails the request). Its device-code
 * sign-in, which ChatGPT itself lacks, is granted `signInTokens` at once.
 */
function makeCoordinator(
  storage: CredentialStore,
  endpointGrants: typeof grants = {},
  signInTokens: SubscriptionTokenResponse = tokenResponse(),
): Effect.Effect<SubscriptionCoordinator<ChatgptSession>> {
  grants = endpointGrants;
  return SubscriptionOAuthCoordinator.make(storage, {
    ...chatgptPolicy({ name: 'Synthetic', id: 'synthetic' }),
    signIn: { kind: 'device', grant: () => Effect.succeed(signInTokens) },
  });
}

const freshToken = (coordinator: SubscriptionCoordinator<ChatgptSession>) =>
  Effect.map(coordinator.getFreshSession(), (fresh) => fresh.accessToken);

describe('ChatGPT session coordinator', () => {
  it.effect('refreshes once for concurrent callers', () =>
    Effect.gen(function* () {
      const storage = memoryStorage(expiredSession());
      const { pending, refreshTokens, refreshStarted } = parkedRefresh();
      const coordinator = yield* makeCoordinator(storage, { refreshTokens });

      const a = yield* forkNow(freshToken(coordinator));
      const b = yield* forkNow(freshToken(coordinator));
      // The second caller waits on the lock while the first refreshes, then
      // finds the refreshed session.
      yield* refreshStarted;

      pending.resolve(Response.json(tokenResponse()));
      const [ra, rb] = yield* Effect.all([Fiber.join(a), Fiber.join(b)]);

      expect(ra).toBe('access-1');
      expect(rb).toBe('access-1');
      expect(refreshTokens).toHaveBeenCalledOnce();
    }),
  );

  it.effect('rotates a rejected token once, however many calls sent it', () =>
    Effect.gen(function* () {
      const storage = memoryStorage(
        session({ expiresAtMs: NOW + FIVE_MIN + 60_000 }),
      );
      const refreshTokens = vi.fn(async () => Response.json(tokenResponse()));
      const coordinator = yield* makeCoordinator(storage, { refreshTokens });

      // Two calls sent access-0 and both got a 401, one after the other:
      // the second finds the token already replaced and leaves it.
      yield* withHttp(coordinator.refreshRejected(ACCOUNT, 'access-0'));
      yield* withHttp(coordinator.refreshRejected(ACCOUNT, 'access-0'));

      expect(refreshTokens).toHaveBeenCalledOnce();
      expect(storage.peek()).toMatchObject({ accessToken: 'access-1' });
    }),
  );

  it.effect('does not restore a session when sign-out races with refresh', () =>
    Effect.gen(function* () {
      const storage = memoryStorage(expiredSession());
      const { pending, refreshTokens, refreshStarted } = parkedRefresh();
      const coordinator = yield* makeCoordinator(storage, { refreshTokens });

      const token = yield* forkNow(freshToken(coordinator));
      yield* refreshStarted;

      // The sign-out waits for the exchange in flight, then drops the tokens
      // it stored, keeping the account to sign in to again.
      const signedOut = yield* forkNow(coordinator.signOut(ACCOUNT));
      pending.resolve(Response.json(tokenResponse()));

      expect(yield* Fiber.join(token)).toBe('access-1');
      yield* Fiber.join(signedOut);
      expect(storage.peek()).toEqual({
        signedOut: true,
        accountId: WORKSPACE,
        email: 'user@example.com',
      });
    }),
  );

  it.effect(
    'does not clear a newer login when a stale refresh is rejected',
    () =>
      Effect.gen(function* () {
        const storage = memoryStorage(expiredSession());
        const { pending, refreshTokens, refreshStarted } = parkedRefresh();
        const coordinator = yield* makeCoordinator(
          storage,
          { refreshTokens },
          tokenResponse({
            access_token: 'access-new',
            refresh_token: 'refresh-new',
          }),
        );

        const token = yield* forkNow(freshToken(coordinator));
        yield* refreshStarted;

        // A sign-in whose grant completed stores it after the exchange in
        // flight.
        const signedIn = yield* forkNow(coordinator.signIn(NO_PROMPTS));
        pending.resolve(revoked());

        const error = yield* throughAdoptionWait(joinFailure(token));
        yield* Fiber.join(signedIn);
        expect(error).toMatchObject({
          kind: 'fatal',
          needsReauth: true,
        });
        expect(storage.peek()).toMatchObject({ accessToken: 'access-new' });
      }),
  );

  it.effect(
    'adopts the session another process stored when its own refresh is rejected',
    () =>
      Effect.gen(function* () {
        const storage = memoryStorage(expiredSession());
        const { pending, refreshTokens, refreshStarted } = parkedRefresh();
        const coordinator = yield* makeCoordinator(storage, { refreshTokens });

        const token = yield* forkNow(freshToken(coordinator));
        yield* refreshStarted;

        // Another host shares the credential file and not this coordinator's
        // lock: it exchanged the same refresh token first and stored what it
        // got, which is why the exchange in flight is refused.
        yield* storage.set(
          RECORD,
          JSON.stringify(
            session({
              accessToken: 'access-other',
              refreshToken: 'refresh-other',
            }),
          ),
        );
        pending.resolve(revoked());

        expect(yield* Fiber.join(token)).toBe('access-other');
        expect(storage.peek()).toMatchObject({ refreshToken: 'refresh-other' });
      }),
  );

  it.effect(
    'waits for the session another process has yet to store when its own refresh is rejected',
    () =>
      Effect.gen(function* () {
        const storage = memoryStorage(expiredSession());
        let rejected = false;
        const coordinator = yield* makeCoordinator(
          {
            ...storage,
            // The other process stores right after this one read the record.
            get: (name) =>
              Effect.tap(storage.get(name), () =>
                rejected && name === RECORD
                  ? storage.set(
                      RECORD,
                      JSON.stringify(
                        session({
                          accessToken: 'access-other',
                          refreshToken: 'refresh-other',
                        }),
                      ),
                    )
                  : Effect.void,
              ),
          },
          {
            refreshTokens: async () => {
              rejected = true;
              return revoked();
            },
          },
        );

        expect(
          yield* throughAdoptionWait(withHttp(freshToken(coordinator))),
        ).toBe('access-other');
      }),
  );

  it.effect(
    'keeps the previous refresh token when the response omits a new one',
    () =>
      Effect.gen(function* () {
        const storage = memoryStorage(expiredSession());
        const refreshTokens = async () =>
          Response.json(tokenResponse({ refresh_token: undefined }));
        const coordinator = yield* makeCoordinator(storage, { refreshTokens });
        yield* withHttp(freshToken(coordinator));
        expect(storage.peek()).toMatchObject({ refreshToken: 'refresh-0' });
      }),
  );

  it.effect("keeps the session when a proxy's page answers the refresh", () =>
    Effect.gen(function* () {
      const storage = memoryStorage(expiredSession());
      const refreshTokens = async () =>
        new Response('<html>Blocked</html>', { status: 403 });
      const coordinator = yield* makeCoordinator(storage, { refreshTokens });

      const error = yield* Effect.flip(withHttp(freshToken(coordinator)));
      expect(error).toMatchObject({
        kind: 'transient',
        message: 'Token refresh failed (HTTP 403)',
      });
      const status = yield* coordinator.getStatus();
      expect(status.active).toMatchObject({ signedIn: true });
    }),
  );

  it.effect('serves an unexpired session whose early refresh fails', () =>
    Effect.gen(function* () {
      const storage = memoryStorage(session({ expiresAtMs: NOW + 60_000 }));
      const refreshTokens = async () => new Response(null, { status: 503 });
      const coordinator = yield* makeCoordinator(storage, { refreshTokens });

      expect(yield* withHttp(freshToken(coordinator))).toBe('access-0');
    }),
  );

  it.effect(
    'warns that an unreadable session was not ended at the provider',
    () =>
      Effect.gen(function* () {
        const warnings: string[] = [];
        const captured = Logger.make(({ logLevel, message }) => {
          if (logLevel === 'Warn') warnings.push(String(message));
        });
        const storage = memoryStorage();
        yield* storage.set(RECORD, '{not json');
        const coordinator = yield* makeCoordinator(storage);
        yield* withHttp(coordinator.signOut(ACCOUNT)).pipe(
          Effect.provide(Logger.layer([captured])),
        );
        expect(storage.peek()).toBeUndefined();
        expect(warnings.join('\n')).toMatch(/not ended/);
      }),
  );

  describe('several accounts', () => {
    /** A second account, `k2`, signed in beside the first. */
    const withSecond = (storage: CredentialStore) =>
      storage.set(
        'auth.chatgpt.account.k2',
        JSON.stringify(
          session({
            accessToken: 'access-k2',
            refreshToken: 'refresh-k2',
            email: 'other@example.com',
          }),
        ),
      );

    it.effect('moves new reads to a switched account, not pinned ones', () =>
      Effect.gen(function* () {
        const storage = memoryStorage(session());
        yield* withSecond(storage);
        const coordinator = yield* makeCoordinator(storage);

        yield* coordinator.switchTo('k2');

        expect(yield* withHttp(freshToken(coordinator))).toBe('access-k2');
        const pinned = yield* withHttp(coordinator.getFreshSession(ACCOUNT));
        expect(pinned.accessToken).toBe('access-0');
      }),
    );

    it.effect(
      'keeps a rejected account in use rather than billing another',
      () =>
        Effect.gen(function* () {
          const storage = memoryStorage(expiredSession());
          yield* withSecond(storage);
          const coordinator = yield* makeCoordinator(storage, {
            refreshTokens: async () => revoked(),
          });

          yield* throughAdoptionWait(
            Effect.flip(withHttp(freshToken(coordinator))),
          );

          const status = yield* coordinator.getStatus();
          expect(status.active).toMatchObject({
            key: ACCOUNT,
            signedIn: false,
          });
          expect(
            yield* Effect.flip(withHttp(freshToken(coordinator))),
          ).toMatchObject({ kind: 'expired' });
        }),
    );

    it.effect('hands over to another signed-in account at sign-out', () =>
      Effect.gen(function* () {
        const storage = memoryStorage(session());
        yield* withSecond(storage);
        const coordinator = yield* makeCoordinator(storage);

        yield* withHttp(coordinator.signOut(ACCOUNT));

        const status = yield* coordinator.getStatus();
        expect(status.active?.key).toBe('k2');
        expect(status.accounts).toEqual([
          expect.objectContaining({ key: 'k2', signedIn: true }),
          expect.objectContaining({ key: ACCOUNT, signedIn: false }),
        ]);
      }),
    );

    it.effect(
      'stores nothing when a sign-in again lands on another account',
      () =>
        Effect.gen(function* () {
          const storage = memoryStorage();
          yield* withSecond(storage);
          const coordinator = yield* makeCoordinator(storage);

          const failure = yield* Effect.flip(
            withHttp(coordinator.signIn(NO_PROMPTS, 'k2')),
          );

          expect(failure).toMatchObject({ kind: 'config' });
          expect(storage.peek()).toBeUndefined();
        }),
    );
  });
});
