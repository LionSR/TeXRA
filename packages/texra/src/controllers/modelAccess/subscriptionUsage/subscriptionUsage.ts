/**
 * A plan's usage meter, as the status bar, the settings page and the
 * terminal show it: what the process knows of the plan's quota
 * (`PlanQuotas`), as the one record they read. A read always succeeds: a
 * failed request is the record's `unknown`, so a caller has no error case
 * to write.
 */
import { Effect } from 'effect';
import type { KeyPlanRoute } from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { PlanQuotas, type PlanQuota } from '@texra-ai/worldline/host';
import type { Secrets, SettingsStores } from '@texra-ai/worldline/plugins';
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  SUBSCRIPTION_ROUTES,
  type DeclinableUsageRoute,
} from '@texra-ai/worldline/schemas';
import type { HttpClient } from 'effect/http';

import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import {
  CODING_PLAN_SUBSCRIPTIONS,
  codingPlanForUsageRoute,
} from '@texra/shared/model/codingPlans';

/** `quota` as `plan`'s meter; none for a plan nothing states the quota of. */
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
          percentUsed: window.percentUsed,
          resetAt: window.resetAt,
          windowMinutes: window.windowMinutes,
        })),
      };
    case 'failed':
      return { plan, unknown: quota.reason };
    case 'unobserved':
      return { plan, unknown: quota.state };
    case 'unread':
      return undefined;
  }
};

/** The usage of the coding plan `route` bills through, with the key and
 *  settings `stores` hold. A coding plan's quota comes from its endpoint, so
 *  it always has a meter. */
export const subscriptionUsage = (
  stores: SettingsStores,
  route: KeyPlanRoute,
): Effect.Effect<
  PlanUsage,
  never,
  PlanQuotas | HttpClient.HttpClient | Secrets | SubscriptionAccounts
> =>
  PlanQuotas.use((quotas) => quotas.read(route, stores)).pipe(
    Effect.flatMap((quota) => {
      const usage = planUsageOf(route, quota);
      return usage === undefined
        ? Effect.die(
            new Error(
              `${codingPlanForUsageRoute(route).displayName}'s quota is ${quota.state}; a coding plan's is read from its endpoint.`,
            ),
          )
        : Effect.succeed(usage);
    }),
  );

/**
 * What the replies billed to each account of the signed-in subscriptions
 * said of its quota in this process, for that account's row in Settings.
 * An account none has said it of has no entry; a subscription whose replies
 * state no quota (Grok) has none. A subscription whose accounts cannot be
 * listed has none either: its own section says why.
 */
const accountUsage = (): Effect.Effect<
  readonly PlanUsage[],
  never,
  PlanQuotas | SubscriptionAccounts
> =>
  Effect.forEach(
    SUBSCRIPTION_AUTH_PROVIDERS,
    (provider) => {
      const plan = SUBSCRIPTION_ROUTES[provider];
      return SubscriptionAccounts.use((accounts) =>
        accounts[plan].getStatus(),
      ).pipe(
        Effect.flatMap(({ accounts }) =>
          Effect.forEach(accounts, ({ key }) =>
            PlanQuotas.use((quotas) => quotas.readAccount(plan, key)).pipe(
              Effect.map((quota) => {
                const usage = planUsageOf(plan, quota);
                return usage === undefined || 'unknown' in usage
                  ? []
                  : [{ ...usage, account: key }];
              }),
            ),
          ),
        ),
        Effect.map((usages) => usages.flat()),
        Effect.catch((error) =>
          Effect.logWarning(
            `Could not list the ${plan} accounts for their usage: ${error.message}`,
          ).pipe(Effect.as([])),
        ),
      );
    },
    { concurrency: 'unbounded' },
  ).pipe(Effect.map((usages) => usages.flat()));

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
      accountUsage(),
    ],
    { concurrency: 'unbounded' },
  ).pipe(Effect.map(([plans, accounts]) => [...plans, ...accounts]));
