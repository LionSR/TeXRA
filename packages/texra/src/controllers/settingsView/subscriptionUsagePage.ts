/** The settings view's plan usage: what the process knows of each coding
 *  plan's quota and of each saved subscription account's (`PlanQuotas`). */
import { Effect, Predicate, Record } from 'effect';
import { PlanQuotas } from '@texra-ai/worldline/host';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
import { SUBSCRIPTION_ROUTES } from '@texra-ai/worldline/schemas';

import type { SubscriptionUsagePage } from '@texra/shared/settingsView/settingsViewMessages';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';

export const buildSubscriptionUsagePage = Effect.fn(
  'buildSubscriptionUsagePage',
)(function* (config: ConfigProvider) {
  const quotas = yield* PlanQuotas;
  const [plans, accounts] = yield* Effect.all(
    [
      Effect.forEach(
        CODING_PLAN_SUBSCRIPTIONS,
        ({ usageRoute }) => quotas.read(usageRoute, config),
        { concurrency: 'unbounded' },
      ),
      quotas.accounts,
    ],
    { concurrency: 'unbounded' },
  );
  return {
    plans: plans.filter(Predicate.isNotUndefined),
    accounts: Record.map(SUBSCRIPTION_ROUTES, (route) =>
      Object.fromEntries(
        accounts.flatMap(({ account, usage }) =>
          usage.plan === route ? [[account, usage]] : [],
        ),
      ),
    ),
  } satisfies SubscriptionUsagePage;
});
