/**
 * A plan's usage meter, as the status bar, the settings page and the
 * terminal show it: what the process knows of the plan's quota
 * (`PlanQuotas`), as the one record they read. A read always succeeds: a
 * failed request is the record's `unknown`, so a caller has no error case
 * to write.
 */
import { Effect, Predicate } from 'effect';
import type { KeyPlanRoute } from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { PlanQuotas, type PlanQuota } from '@texra-ai/worldline/host';
import type { Secrets, SettingsStores } from '@texra-ai/worldline/plugins';
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  SUBSCRIPTION_ROUTES,
  type DeclinableUsageRoute,
  type SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';
import type { HttpClient } from 'effect/http';

import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';

/** `quota` as `plan`'s meter; none for a plan nothing states the quota of,
 *  and none for a plan with no credential to ask with, whose key row says
 *  so on every surface. */
export const planUsageOf = (
  plan: DeclinableUsageRoute,
  quota: PlanQuota,
): PlanUsage | undefined => {
  switch (quota.state) {
    case 'read':
    case 'observed':
      return {
        plan,
        ...(quota.state === 'read' &&
          quota.planName && { planName: quota.planName }),
        at: quota.at,
        windows: quota.windows.map((window) => ({
          name: window.name,
          model: window.model,
          percentUsed: window.percentUsed,
          resetAt: window.resetAt,
          windowMinutes: window.windowMinutes,
        })),
      };
    case 'failed':
      return quota.reason === 'missing_credentials'
        ? undefined
        : { plan, unknown: quota.reason };
    case 'unobserved':
      return { plan, unknown: quota.state };
    case 'unread':
      return undefined;
  }
};

/** The usage of the coding plan `route` bills through, with the key and
 *  settings `stores` hold; none while the plan has no key. */
export const subscriptionUsage = (
  stores: SettingsStores,
  route: KeyPlanRoute,
): Effect.Effect<
  PlanUsage | undefined,
  never,
  PlanQuotas | HttpClient.HttpClient | Secrets | SubscriptionAccounts
> =>
  PlanQuotas.use((quotas) => quotas.read(route, stores)).pipe(
    Effect.map((quota) => planUsageOf(route, quota)),
  );

/**
 * What the replies billed to each of `provider`'s accounts said of its quota
 * in this process, for that account's row in Settings. An account none has
 * said it of has no entry, and neither has a subscription whose replies state
 * no quota (Grok). Accounts that cannot be listed have none: the
 * subscription's own section says why.
 */
const accountUsage = (
  stores: SettingsStores,
  provider: SubscriptionAuthProvider,
) => {
  const plan = SUBSCRIPTION_ROUTES[provider];
  return Effect.gen(function* () {
    const quotas = yield* PlanQuotas;
    const { accounts } = yield* SubscriptionAccounts.use((all) =>
      all[plan].getStatus(),
    );
    const usages = yield* Effect.forEach(accounts, ({ key }) =>
      Effect.map(quotas.read(plan, stores, key), (quota) => {
        const usage = planUsageOf(plan, quota);
        return usage === undefined || 'unknown' in usage
          ? []
          : [{ ...usage, account: key }];
      }),
    );
    return usages.flat();
  }).pipe(
    Effect.catch((error) =>
      Effect.logWarning(
        `Could not list the ${plan} accounts for their usage: ${error.message}`,
      ).pipe(Effect.as([])),
    ),
  );
};

/** Every coding plan's usage and each subscription account's, for a
 *  settings-view refresh. */
export const allSubscriptionUsage = (
  stores: SettingsStores,
): Effect.Effect<
  readonly PlanUsage[],
  never,
  PlanQuotas | HttpClient.HttpClient | Secrets | SubscriptionAccounts
> =>
  Effect.all(
    [
      Effect.forEach(
        CODING_PLAN_SUBSCRIPTIONS,
        (plan) => subscriptionUsage(stores, plan.usageRoute),
        { concurrency: 'unbounded' },
      ),
      Effect.forEach(
        SUBSCRIPTION_AUTH_PROVIDERS,
        (provider) => accountUsage(stores, provider),
        { concurrency: 'unbounded' },
      ),
    ],
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.map(([plans, accounts]) => [
      ...plans.filter(Predicate.isNotUndefined),
      ...accounts.flat(),
    ]),
  );
