// Third-party imports
import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { describe, expect, vi } from 'vitest';

// Local imports
import { chatgptPolicy } from '../../src/oauth/chatgpt/chatgptProvider.js';
import {
  loginWithLoopback,
  LoopbackTransportUnavailableError,
} from '../../src/oauth/loopbackLogin.js';
import { SubscriptionAccounts } from '../../src/oauth/subscriptionAccounts.js';
import type { ChatgptSession } from '../../src/oauth/chatgpt/chatgptProvider.js';
import type { CredentialStore } from '../../src/providers/credentials.js';
import type { SubscriptionAuthorizeRequest } from '../../src/oauth/subscriptionCoordinator.js';

/** The app the sign-in registers as. */
const CLIENT = Object.freeze({ name: 'Synthetic', id: 'synthetic' });

/** The callback path ChatGPT's sign-in returns to. */
const CALLBACK_PATH = '/auth/callback';

/** The ChatGPT login program with the HTTP client a host provides. */
const login = (
  options: Omit<
    Parameters<
      typeof loginWithLoopback<SubscriptionAuthorizeRequest, ChatgptSession>
    >[0],
    'loopback'
  >,
) => {
  const { signIn: browser, displayName } = chatgptPolicy(CLIENT);
  if (browser.kind !== 'browser')
    throw new Error('ChatGPT has no browser sign-in');
  return loginWithLoopback({
    ...options,
    loopback: { ...browser, displayName },
  }).pipe(Effect.provide(FetchHttpClient.layer));
};

// it.live throughout: the flow binds a real loopback socket on the ChatGPT
// callback port (or any free one), answers real fetches, and its callback
// wait sits under the live AUTH_CALLBACK_TIMEOUT.
/** A credential store over `secrets`. */
const mapStore = (secrets: Map<string, string>): CredentialStore => ({
  get: (key) => Effect.sync(() => secrets.get(key)),
  set: (key, value) =>
    Effect.sync(() => {
      secrets.set(key, value);
    }),
  delete: (key) =>
    Effect.sync(() => {
      secrets.delete(key);
    }),
  listStoredKeys: () => Effect.sync(() => [...secrets.keys()]),
});

describe('ChatGPT loopback login', () => {
  it.live(
    'ignores stale callback errors and accepts a later valid callback',
    () =>
      Effect.gen(function* () {
        const state = 'expected-state';
        const verifier = 'verifier';
        const expectedSession: ChatgptSession = {
          accessToken: 'access-token',
          refreshToken: 'refresh-token',
          expiresAtMs: Date.now() + 60_000,
        };
        let request: SubscriptionAuthorizeRequest | undefined;
        const exchange = vi.fn(() => Effect.succeed(expectedSession));

        const session = yield* login({
          authorize: (port: number) => {
            const redirectUri = `http://127.0.0.1:${port}${CALLBACK_PATH}`;
            const url = new URL('https://auth.example.test/oauth/authorize');
            url.searchParams.set('redirect_uri', redirectUri);
            url.searchParams.set('state', state);
            request = {
              url: url.toString(),
              verifier,
              state,
              nonce: 'nonce',
              redirectUri,
              clientId: 'dynamic_agent_client',
            };
            return Effect.succeed(request);
          },
          exchange,
          openBrowser: () =>
            Effect.promise(async () => {
              if (request === undefined) {
                throw new Error(
                  'The browser opened before the authorize request.',
                );
              }
              const callback = new URL(request.redirectUri);

              callback.search = new URLSearchParams({
                state: 'stale-state',
                code: 'stale-code',
              }).toString();
              expect((await fetch(callback)).status).toBe(400);

              callback.search = new URLSearchParams({
                state,
                code: 'valid-code',
                client_id: 'oaiapp_issued',
              }).toString();
              expect((await fetch(callback)).status).toBe(200);
            }),
        });

        expect(session).toEqual(expectedSession);
        // The client a registering sign-in was issued reaches the exchange.
        expect(exchange).toHaveBeenCalledWith(request, {
          code: 'valid-code',
          clientId: 'oaiapp_issued',
        });
      }),
  );

  // An account's sign-in is handed around as a function (the app reads it
  // off the account), so it must not depend on being called as a method.
  it.live('runs a sign-in read off its account', () =>
    Effect.gen(function* () {
      const secrets = new Map<string, string>();
      const store = mapStore(secrets);
      const accounts = yield* SubscriptionAccounts.make(store, CLIENT);
      const { signIn } = accounts['chatgpt-subscription'];
      const failure = yield* Effect.flip(
        signIn({
          device: () => Effect.void,
          browser: () =>
            Effect.fail(
              new LoopbackTransportUnavailableError({
                message: 'No browser here.',
              }),
            ),
        }),
      ).pipe(Effect.provide(FetchHttpClient.layer));
      expect(failure.message).toBe('No browser here.');
    }),
  );

  // OpenAI binds a client to the account and workspace that registered it
  // and refuses it for any other on its own page, with no callback; and it
  // asks that a sign-in again to the same account use that account's client.
  it.live(
    'registers a client to add an account, and signs in again through its own',
    () =>
      Effect.gen(function* () {
        const secrets = new Map<string, string>([
          [
            'auth.chatgpt.account.k1',
            JSON.stringify({
              signedOut: true,
              email: 'user@example.com',
              clientId: 'oaiapp_earlier',
            }),
          ],
        ]);
        const accounts = yield* SubscriptionAccounts.make(
          mapStore(secrets),
          CLIENT,
        );
        const { signIn } = accounts['chatgpt-subscription'];
        const authorizeUrl = (account?: string) => {
          let opened: URL | undefined;
          return Effect.flip(
            signIn(
              {
                device: () => Effect.void,
                browser: (url) => {
                  opened = new URL(url);
                  return Effect.fail(
                    new LoopbackTransportUnavailableError({ message: 'Stop.' }),
                  );
                },
              },
              account,
            ),
          ).pipe(
            Effect.provide(FetchHttpClient.layer),
            Effect.map(() => opened?.searchParams),
          );
        };
        const added = yield* authorizeUrl();
        expect(added?.get('client_id')).toBe('dynamic_agent_client');
        expect(added?.get('agent_name_hint')).toBe(CLIENT.name);
        const again = yield* authorizeUrl('k1');
        expect(again?.get('client_id')).toBe('oaiapp_earlier');
        expect(again?.get('login_hint')).toBe('user@example.com');
        expect(again?.has('agent_name_hint')).toBe(false);
        expect(again?.get('ext_agent_host_id')).toBe(
          added?.get('ext_agent_host_id'),
        );
      }),
  );
});
