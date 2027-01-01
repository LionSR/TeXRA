import { Clock, Effect } from 'effect';

import {
  API_KEY_PROVIDER_IDS,
  apiKeyOrigins,
  providerDisplayName,
} from '@texra-ai/llm';
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { PlanQuotas } from '@texra-ai/worldline/host';
import { Secrets, type ConfigProvider } from '@texra-ai/worldline/plugins';
import { formatSubscriptionUsageSummary } from '@ui/copy/subscriptionUsage';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';
import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import {
  codingPlanStatusText,
  OTHERWISE_OWN_API_KEYS,
  subscriptionStatusText,
} from '@ui/copy/modelAccess';

import {
  readModelAccessStatus,
  type ModelAccessStatus,
} from '@texra/controllers/modelAccess/modelAccessPreference';

/** One line per subscription and coding-plan preference, with what a plan has
 *  used (`planUsage`, in the plans' order) where it was read, then what pays
 *  for the rest. */
const modelAccessLines = (
  access: ModelAccessStatus,
  planUsage: ReadonlyArray<string | undefined> = [],
): readonly string[] => [
  ...SUBSCRIPTION_AUTH_PROVIDERS.map(
    (provider) =>
      `${SUBSCRIPTION_AUTH_COPY[provider].label}: ${subscriptionStatusText(provider, access.subscriptions[provider])}`,
  ),
  ...CODING_PLAN_SUBSCRIPTIONS.map(({ displayName, usageRoute }, index) =>
    joinFacts([
      `${displayName}: ${codingPlanStatusText(access.codingPlans[usageRoute])}`,
      planUsage[index],
    ]),
  ),
  OTHERWISE_OWN_API_KEYS,
];

export const loadCliModelAccessLines = (config: ConfigProvider) =>
  Effect.map(readModelAccessStatus(config), (access) =>
    modelAccessLines(access),
  );

/** Render each detailed account/access fact on its owning route. */
export const loadCliDetailedAccountStatusLines = Effect.fn(
  'apiStatus.loadCliDetailedAccountStatusLines',
)(function* (config: ConfigProvider) {
  const [access, keyStatuses] = yield* Effect.all(
    [
      readModelAccessStatus(config),
      Effect.flatMap(Secrets, apiKeyOrigins),
    ] as const,
    { concurrency: 'unbounded' },
  );
  // Detailed `/login status` is user-invoked, so reopening it is the manual
  // refresh path: the cached usage is dropped first, so every read below
  // asks its plan's endpoint.
  const quotas = yield* PlanQuotas;
  yield* quotas.invalidate;
  const usages = yield* Effect.forEach(
    CODING_PLAN_SUBSCRIPTIONS,
    ({ usageRoute }) => quotas.read(usageRoute, config),
    { concurrency: 'unbounded' },
  );
  const now = yield* Clock.currentTimeMillis;
  const otherPersonalKeys = API_KEY_PROVIDER_IDS.filter(
    (provider) =>
      keyStatuses[provider] !== 'none' &&
      !CODING_PLAN_SUBSCRIPTIONS.some(
        (plan) => plan.exclusiveCredential && plan.apiProvider === provider,
      ),
  );
  return [
    ...modelAccessLines(
      access,
      usages.map(
        (usage) => usage && formatSubscriptionUsageSummary(usage, now),
      ),
    ),
    ...(otherPersonalKeys.length > 0
      ? [
          `Other API keys: ${otherPersonalKeys.map((provider) => providerDisplayName(provider)).join(', ')}`,
        ]
      : []),
  ];
});
