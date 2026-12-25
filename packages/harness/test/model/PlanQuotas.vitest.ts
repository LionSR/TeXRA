import { layer } from '@effect/vitest';
import { Effect, Fiber, Layer } from 'effect';
import { FetchHttpClient } from 'effect/http';
import { afterEach, expect, vi } from 'vitest';
import { SubscriptionAccounts } from '@texra-ai/llm/node';

import { PlanQuotas } from '@model/planQuotas';
import { nodePlatformServices } from '@platform/defaults/nodeServices';
import { Secrets } from '@texra-ai/worldline/plugins';
import { fakeConfig, FakeSecrets } from '@test/support/FakePlatform';
import type { HttpClient } from 'effect/http';

/** The request the endpoint reads make through `FetchHttpClient.Fetch`. */
type UsageFetch = (url: string | URL, init: RequestInit) => Promise<Response>;

/** The API keys the coding-plan reads take out of secret storage. */
const CODING_PLAN_KEYS = {
  'apiKey.kimiCode': 'kimiCode-secret',
  'apiKey.glm': 'glm-secret',
};

const config = fakeConfig();

/**
 * The suite's one run edge: a read is a program over the process's HTTP
 * client, which takes the fake `fetch` provided here as the reference it
 * consults per request, and the coding-plan keys as the process `Secrets`.
 */
function usage<A>(
  program: Effect.Effect<
    A,
    never,
    HttpClient.HttpClient | Secrets | SubscriptionAccounts
  >,
  http: UsageFetch,
): Effect.Effect<A, never, HttpClient.HttpClient> {
  return program.pipe(
    Effect.provideService(
      FetchHttpClient.Fetch,
      // cast: the reads only call it; the fake has none of fetch's statics.
      http as unknown as typeof globalThis.fetch,
    ),
    Effect.provide(
      Secrets.layer(new FakeSecrets(CODING_PLAN_KEYS), {
        name: 'Synthetic',
        id: 'synthetic',
      }),
    ),
  );
}

// Live clock: the in-flight requests run in real time. Each case builds its
// own quotas, so no answer one caches reaches another.
layer(Layer.merge(FetchHttpClient.layer, nodePlatformServices), {
  excludeTestServices: true,
})('PlanQuotas', (it) => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.effect(
    'maps HTTP 401 to invalid credentials without exposing details',
    () =>
      Effect.gen(function* () {
        const http = vi.fn<UsageFetch>(async () =>
          Response.json({ secret: 'must not escape' }, { status: 401 }),
        );
        const quotas = yield* PlanQuotas;
        const quota = yield* usage(
          quotas.read('kimi-code-subscription', config),
          http,
        );
        expect(quota).toMatchObject({ unknown: 'invalid_credentials' });
        expect(JSON.stringify(quota)).not.toContain('secret');
      }).pipe(Effect.provide(PlanQuotas.layer)),
  );

  // Pins the return path of an invalidated fetch: the caller
  // already waiting on an invalidated fetch accepts one stale read, but the
  // stale result never enters the cache — later callers see new-account usage.
  it.effect('keeps an invalidated in-flight answer out of the cache', () =>
    Effect.gen(function* () {
      const responses: Array<(response: Response) => void> = [];
      const firstRequest = Promise.withResolvers<void>();
      const secondRequest = Promise.withResolvers<void>();
      const http = vi.fn<UsageFetch>(
        () =>
          new Promise<Response>((resolve) => {
            (responses.length === 0 ? firstRequest : secondRequest).resolve();
            responses.push(resolve);
          }),
      );
      const quotas = yield* PlanQuotas;
      const read = quotas.read('kimi-code-subscription', config);

      const oldAccountRequest = yield* Effect.forkChild(usage(read, http));
      yield* Effect.promise(() => firstRequest.promise);
      yield* quotas.invalidate;
      const newAccountRequest = yield* Effect.forkChild(usage(read, http));
      yield* Effect.promise(() => secondRequest.promise);

      responses[0]?.(Response.json({ usage: { limit: 100, remaining: 90 } }));
      responses[1]?.(Response.json({ usage: { limit: 100, remaining: 20 } }));

      const oldCallerQuota = yield* Fiber.join(oldAccountRequest);
      const newCallerQuota = yield* Fiber.join(newAccountRequest);
      expect(oldCallerQuota).toMatchObject({
        windows: [expect.objectContaining({ percentUsed: 10 })],
      });
      expect(newCallerQuota).toMatchObject({
        windows: [expect.objectContaining({ percentUsed: 80 })],
      });
      expect(yield* usage(read, http)).toBe(newCallerQuota);
      expect(http).toHaveBeenCalledTimes(2);
    }).pipe(Effect.provide(PlanQuotas.layer)),
  );

  // It sends a stopped turn again unasked, so a reading that lags just under
  // the limit must not end it: the turn would only fail and wait once more.
  it.effect('ends a used-up quota’s wait once the plan has clear room', () =>
    Effect.gen(function* () {
      const remaining = [0, 1, 60];
      const http = vi.fn<UsageFetch>(async () =>
        Response.json({
          usage: { limit: 100, remaining: remaining.shift() },
        }),
      );
      const quotas = yield* PlanQuotas;
      const plan = 'kimi-code-subscription';
      const read = quotas.read(plan, config);
      const wait = yield* Effect.forkChild(
        usage(quotas.restored(plan, config), http),
        { startImmediately: true },
      );
      yield* usage(read, http);
      yield* quotas.invalidate;
      yield* usage(read, http);
      yield* Effect.sleep('20 millis');
      expect(wait.pollUnsafe()).toBeUndefined();

      yield* quotas.invalidate;
      yield* usage(read, http);
      yield* Fiber.join(wait);
      expect(http).toHaveBeenCalledTimes(3);
    }).pipe(Effect.provide(PlanQuotas.layer)),
  );

  // A run stays on the account it was bound to after a person switches to
  // another one, and the reset it waits for is that account's.
  it.effect(
    'reads the quota of the account asked for, not the active one',
    () =>
      Effect.gen(function* () {
        const plan = 'chatgpt-subscription';
        const quotas = yield* PlanQuotas;
        const reply = (used: string) => async () =>
          new Response(null, {
            headers: {
              'x-codex-primary-used-percent': used,
              'x-codex-primary-window-minutes': '300',
            },
          });
        for (const [key, used] of [
          ['bound', '100'],
          ['active', '20'],
        ] as const)
          yield* Effect.promise(() =>
            quotas.observing(plan, key, reply(used))('https://example.com'),
          );

        const read = (account?: string) =>
          Effect.gen(function* () {
            const accounts = yield* SubscriptionAccounts;
            const active = { key: 'active', signedIn: true };
            return yield* quotas.read(plan, config, account).pipe(
              Effect.provideService(SubscriptionAccounts, {
                ...accounts,
                [plan]: {
                  // Only the status is read.
                  ...accounts[plan],
                  getStatus: () =>
                    Effect.succeed({
                      accounts: [{ key: 'bound', signedIn: true }, active],
                      active,
                    }),
                },
              }),
            );
          });
        const http = vi.fn<UsageFetch>();
        expect(yield* usage(read('bound'), http)).toMatchObject({
          windows: [expect.objectContaining({ percentUsed: 100 })],
        });
        expect(yield* usage(read(), http)).toMatchObject({
          windows: [expect.objectContaining({ percentUsed: 20 })],
        });
      }).pipe(Effect.provide(PlanQuotas.layer)),
  );
});
