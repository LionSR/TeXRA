/**
 * A plan's usage meter, as the status bar, the settings page and the
 * terminal show it: what the process knows of the plan's quota
 * (`PlanQuotas`), as the one record they read. A read always succeeds: a
 * failed request is the record's `unknown`, so a caller has no error case
 * to write.
 */
import { Effect, Predicate, Record } from 'effect';
import type { KeyPlanRoute, PlanRoute } from '@texra-ai/llm';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import { PlanQuotas, type PlanQuota } from '@texra-ai/worldline/host';
import type { Secrets, SettingsStores } from '@texra-ai/worldline/plugins';
import { SUBSCRIPTION_ROUTES } from '@texra-ai/worldline/schemas';
import type { HttpClient } from 'effect/http';

import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import type { SubscriptionUsagePage } from '@texra/shared/settingsView/settingsViewMessages';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';

/** `quota` as `plan`'s meter; none for a plan nothing states the quota of,
 *  and none for a plan with no credential to ask with, whose key row says
 *  so on every surface. */
export const planUsageOf = (
  plan: PlanRoute,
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
        windows: quota.windows,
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

/** Every coding plan's usage and each subscription account's, for a
 *  settings-view refresh. */
export const allSubscriptionUsage = (
  stores: SettingsStores,
): Effect.Effect<
  SubscriptionUsagePage,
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
      PlanQuotas.use((quotas) => quotas.accounts),
    ],
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.map(([plans, accounts]) => ({
      plans: plans.filter(Predicate.isNotUndefined),
      accounts: Record.map(SUBSCRIPTION_ROUTES, (route) =>
        Object.fromEntries(
          accounts.flatMap(({ account, ...usage }) =>
            usage.plan === route ? [[account, usage]] : [],
          ),
        ),
      ),
    })),
  );
