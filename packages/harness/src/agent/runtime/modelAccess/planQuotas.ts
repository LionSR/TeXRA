/**
 * What the process knows of each subscription plan's quota: the one owner
 * of every read of it, for the runs (the `resources` tool) and the hosts'
 * usage meters alike. Where a plan states its quota is llm's fact
 * (`PLAN_QUOTA_SOURCES`). A plan with a quota endpoint is asked there with
 * its key, on its region's platform, the answer kept 30 seconds and one
 * request shared by the readers that ask meanwhile. A plan whose replies
 * state their quota windows in their headers has them handed here as each
 * reply arrives ({@link PlanQuotasShape.observing}), so what is known is
 * the last reply's word for each account and when it came: `read` gives the
 * active account's, `readAccount` any account's.
 */
import { Cache, Cause, Clock, Context, Duration, Effect, Layer } from 'effect';
import { HttpClientError } from 'effect/http';
import type { HttpClient } from 'effect/http';
import {
  apiKey,
  isAuthFailureStatus,
  PLAN_ROUTES,
  type PlanRoute,
} from '@texra-ai/llm';
import {
  type EndpointPlanRoute,
  fetchPlanUsage,
  PLAN_QUOTA_SOURCES,
  type PlanUsageWindow,
  type ProviderRegion,
  replyPlanUsage,
  type ReplyPlanRoute,
  SubscriptionAccounts,
} from '@texra-ai/llm/node';

import { logFailure } from '@logger/effectLog';
import { readSubscriptionStatus, Secrets } from '@platform/secrets';
import {
  Settings,
  type SettingsStores,
  type StateReadFailed,
} from '@shared/config/settings';
import type { PlanQuotaFailure } from '@shared/model/planQuota';
import { providerRegionSetting } from '@shared/state/providerSettings';
import { toErrorMessage } from '@utils/errors/errorMessage';

const CHANNEL = 'PlanQuotas';

/** How long an endpoint's answer serves before the next read asks again. */
const ENDPOINT_TTL = Duration.seconds(30);

/**
 * What is known of one plan's quota now. `at` is when it was learned, in
 * epoch milliseconds: an endpoint's answer when it came, a reply's when it
 * arrived, which may be long ago when no request was made since.
 */
export type PlanQuota =
  /** The plan's quota endpoint answered. */
  | {
      readonly state: 'read';
      readonly at: number;
      /** The plan's tier as the provider names it, when it says. */
      readonly planName?: string;
      readonly windows: readonly PlanUsageWindow[];
    }
  /** The plan's quota endpoint gave no windows. */
  | {
      readonly state: 'failed';
      readonly at: number;
      readonly reason: PlanQuotaFailure;
    }
  /** A reply on the plan stated its windows. */
  | {
      readonly state: 'observed';
      readonly at: number;
      readonly windows: readonly PlanUsageWindow[];
    }
  /** The plan's replies state its quota, and none has in this process. */
  | { readonly state: 'unobserved' }
  /** Nothing this process reads states the plan's quota. */
  | { readonly state: 'unread' };

/** One cached endpoint answer: the plan and the platform its key is for. */
interface EndpointKey {
  readonly route: EndpointPlanRoute;
  readonly region: ProviderRegion;
}

/** The platform `route`'s key belongs to: its provider's region toggle, or
 *  `international` for a provider with one platform. */
const planRegion = (
  route: EndpointPlanRoute,
  stores: SettingsStores,
): Effect.Effect<ProviderRegion, StateReadFailed> => {
  const row = providerRegionSetting(PLAN_ROUTES[route].provider);
  return row === undefined
    ? Effect.succeed('international')
    : Effect.map(Settings.get(stores, row), (china) =>
        china ? 'china' : 'international',
      );
};

/** The process's plan quotas. */
export interface PlanQuotasShape {
  /** What is known of `route`'s quota now, asked of its endpoint with the
   *  key and settings `stores` hold when the cached answer has expired. A
   *  failure is the answer's `failed` state, logged here, never the
   *  read's. */
  readonly read: (
    route: PlanRoute,
    stores: SettingsStores,
  ) => Effect.Effect<
    PlanQuota,
    never,
    HttpClient.HttpClient | Secrets | SubscriptionAccounts
  >;
  /** What the replies billed to `account` on `plan` said of its quota in
   *  this process: `observed`, or `unobserved` before one did. `unread` for
   *  a plan whose replies state none, an endpoint plan among them (its key
   *  has no accounts). It asks nothing: a session plan's quota is learned
   *  only from its replies. */
  readonly readAccount: (
    plan: PlanRoute,
    account: string,
  ) => Effect.Effect<PlanQuota>;
  /** Drop `route`'s cached and in-flight answers (every plan's when
   *  omitted), so the next read asks: after its key or account changed, or
   *  a person's refresh. A reader already waiting still gets its answer,
   *  which is not cached. */
  readonly invalidate: (route?: PlanRoute) => Effect.Effect<void>;
  /** `fetch` for requests billed to `plan` through `account`, the session
   *  account a binding is pinned to: when the plan's replies state its
   *  quota, each reply's word is recorded for that account as it arrives;
   *  otherwise `fetch` itself. */
  readonly observing: (
    plan: PlanRoute | null,
    account: string | undefined,
    fetch: typeof globalThis.fetch,
  ) => typeof globalThis.fetch;
}

/** The process's plan quotas ({@link PlanQuotasShape}). */
export class PlanQuotas extends Context.Service<PlanQuotas, PlanQuotasShape>()(
  '@texra-ai/worldline/PlanQuotas',
) {
  static readonly layer: Layer.Layer<PlanQuotas> = Layer.effect(
    PlanQuotas,
    Effect.gen(function* () {
      const clock = yield* Clock.Clock;
      // By plan, then account.
      const observed = new Map<
        string,
        { readonly at: number; readonly windows: readonly PlanUsageWindow[] }
      >();
      const observedKey = (plan: ReplyPlanRoute, account: string) =>
        `${plan}\0${account}`;
      const cache = yield* Cache.makeWith(
        (key: EndpointKey) => askEndpoint(key),
        {
          capacity: 16,
          timeToLive: () => ENDPOINT_TTL,
          requireServicesAt: 'lookup',
        },
      );
      const readAccount: PlanQuotasShape['readAccount'] = (plan, account) =>
        Effect.sync((): PlanQuota => {
          if (!isReplyPlan(plan)) return { state: 'unread' };
          const seen = observed.get(observedKey(plan, account));
          return seen === undefined
            ? { state: 'unobserved' }
            : { state: 'observed', ...seen };
        });
      const read: PlanQuotasShape['read'] = (route, stores) => {
        if (isEndpointPlan(route))
          return planRegion(route, stores).pipe(
            Effect.matchCauseEffect({
              onFailure: (cause) =>
                failed(route, 'request_failed', Cause.squash(cause)),
              onSuccess: (region) => Cache.get(cache, { route, region }),
            }),
          );
        if (!isReplyPlan(route)) return Effect.succeed({ state: 'unread' });
        return SubscriptionAccounts.use((accounts) =>
          readSubscriptionStatus(accounts, route),
        ).pipe(
          Effect.flatMap((status) => {
            const active = status?.active?.key;
            return active === undefined
              ? Effect.succeed<PlanQuota>({ state: 'unobserved' })
              : readAccount(route, active);
          }),
        );
      };
      return PlanQuotas.of({
        read,
        readAccount,
        invalidate: Effect.fn('PlanQuotas.invalidate')(function* (route) {
          for (const key of [...(yield* Cache.keys(cache))])
            if (route === undefined || key.route === route)
              yield* Cache.invalidate(cache, key);
        }),
        observing: (plan, account, fetch) => {
          if (plan === null || account === undefined || !isReplyPlan(plan))
            return fetch;
          const key = observedKey(plan, account);
          return async (input, init) => {
            const response = await fetch(input, init);
            const at = clock.currentTimeMillisUnsafe();
            const usage = replyPlanUsage(plan, response.headers, at);
            if (usage !== null)
              observed.set(key, { at, windows: usage.windows });
            return response;
          };
        },
      });
    }),
  );
}

const isEndpointPlan = (route: PlanRoute): route is EndpointPlanRoute =>
  PLAN_QUOTA_SOURCES[route] === 'endpoint';

const isReplyPlan = (route: PlanRoute): route is ReplyPlanRoute =>
  PLAN_QUOTA_SOURCES[route] === 'reply';

/** A failed endpoint read's answer, its cause logged once here. An
 *  `HttpClientError` carries its request, the plan's key in its headers, so
 *  only its reason is logged. */
const failed = (route: PlanRoute, reason: PlanQuotaFailure, error: unknown) =>
  Effect.gen(function* () {
    const http = HttpClientError.isHttpClientError(error)
      ? error.reason
      : undefined;
    yield* logFailure(
      CHANNEL,
      `The ${route} quota read failed: ${http === undefined ? toErrorMessage(error) : http._tag}`,
    )(
      http === undefined
        ? error
        : {
            reason: http._tag,
            status:
              http._tag === 'StatusCodeError'
                ? http.response.status
                : undefined,
          },
    );
    return {
      state: 'failed',
      at: yield* Clock.currentTimeMillis,
      reason,
    } satisfies PlanQuota;
  });

/** Ask a coding plan's endpoint with the key `Secrets` holds. */
const askEndpoint = ({
  route,
  region,
}: EndpointKey): Effect.Effect<
  PlanQuota,
  never,
  HttpClient.HttpClient | Secrets
> =>
  Effect.flatMap(Secrets, (secrets) =>
    apiKey(secrets, PLAN_ROUTES[route].provider),
  ).pipe(
    Effect.flatMap(({ value }) =>
      value === undefined
        ? Effect.succeed(null)
        : fetchPlanUsage(route, region, value),
    ),
    Effect.flatMap(
      Effect.fnUntraced(function* (usage) {
        const at = yield* Clock.currentTimeMillis;
        if (usage === null)
          return {
            state: 'failed',
            at,
            reason: 'missing_credentials',
          } satisfies PlanQuota;
        if (usage.windows.length === 0)
          return yield* failed(
            route,
            'malformed_response',
            new Error('The answer named no usage window.'),
          );
        return {
          state: 'read',
          at,
          ...(usage.planName !== undefined && { planName: usage.planName }),
          windows: usage.windows,
        } satisfies PlanQuota;
      }),
    ),
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);
      const http = HttpClientError.isHttpClientError(error)
        ? error.reason
        : undefined;
      return failed(
        route,
        isAuthFailureStatus(
          http?._tag === 'StatusCodeError' ? http.response.status : undefined,
        )
          ? 'invalid_credentials'
          : http?._tag === 'DecodeError' && http.cause instanceof SyntaxError
            ? 'malformed_response'
            : 'request_failed',
        error,
      );
    }),
  );
