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
import { Secrets, type SettingsStores } from '@texra-ai/worldline/plugins';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import { formatSubscriptionUsageSummary } from '@ui/copy/subscriptionUsage';
import { subscriptionUsage } from '@texra/controllers/modelAccess/subscriptionUsage/subscriptionUsage';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';
import {
  signedInAccount,
  subscriptionAccountLabel,
  subscriptionOn,
} from '@texra/shared/model/subscriptionAuthStatus';
import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { OTHERWISE_OWN_API_KEYS, PLAN_SETUP } from '@ui/copy/modelAccess';

import {
  formatCliCodingPlanPreference,
  formatCliSubscriptionPreference,
} from '@cli/runtime/models/modelAccessRoute';
import { readModelAccessStatus } from '@texra/controllers/modelAccess/modelAccessPreference';

/** One line per subscription and coding-plan preference, then what pays for the rest. */
export const loadCliModelAccessLines = Effect.fn(
  'apiStatus.loadCliModelAccessLines',
)(function* (stores: SettingsStores) {
  const access = yield* readModelAccessStatus(stores);
  return [
    ...SUBSCRIPTION_AUTH_PROVIDERS.map(
      (provider) =>
        `${SUBSCRIPTION_AUTH_COPY[provider].label} preference: ${formatCliSubscriptionPreference(provider, access.subscriptions[provider])}`,
    ),
    ...CODING_PLAN_SUBSCRIPTIONS.map(
      (plan) =>
        `${plan.displayName} preference: ${formatCliCodingPlanPreference(access, plan)}`,
    ),
    OTHERWISE_OWN_API_KEYS,
  ];
});

/**
 * Build one model-preference status line, or undefined when there is nothing
 * to show (neither preferred nor configured). `configured` says how the
 * route is set up, absent when it is not; a preferred route that is not set
 * up says `missingMessage`.
 */
function formatModelPreferenceLine(
  label: string,
  preferred: boolean,
  configured: string | undefined,
  missingMessage: string,
): string | undefined {
  if (!preferred && configured === undefined) return undefined;
  return joinFacts([
    `${label}: ${preferred ? 'preferred' : 'not preferred'}`,
    configured ?? missingMessage,
  ]);
}

/** Render each detailed account/access fact on its owning route. */
export const loadCliDetailedAccountStatusLines = Effect.fn(
  'apiStatus.loadCliDetailedAccountStatusLines',
)(function* (stores: SettingsStores) {
  const [access, keyStatuses] = yield* Effect.all(
    [
      readModelAccessStatus(stores),
      Effect.flatMap(Secrets, apiKeyOrigins),
    ] as const,
    { concurrency: 'unbounded' },
  );
  // Detailed `/login status` is user-invoked, so reopening it is the manual
  // refresh path: the cached usage is dropped first, so every read below
  // asks its plan's endpoint.
  yield* PlanQuotas.use((quotas) => quotas.invalidate());
  const codingPlanUsageEntries = yield* Effect.forEach(
    CODING_PLAN_SUBSCRIPTIONS,
    (plan) =>
      Effect.map(
        subscriptionUsage(stores, plan.usageRoute),
        (usage) => [plan.usageRoute, usage] as const,
      ),
    { concurrency: 'unbounded' },
  );
  const codingPlanUsage = new Map(codingPlanUsageEntries);
  const now = yield* Clock.currentTimeMillis;
  const lines: string[] = [];
  const withUsage = (line: string, snapshot: PlanUsage | undefined): string => {
    if (!snapshot) return line;
    const summary = formatSubscriptionUsageSummary(snapshot, now);
    return joinFacts([line, summary]);
  };

  for (const provider of SUBSCRIPTION_AUTH_PROVIDERS) {
    const subscription = access.subscriptions[provider];
    const account = signedInAccount(subscription);
    const line = formatModelPreferenceLine(
      SUBSCRIPTION_AUTH_COPY[provider].label,
      subscriptionOn(subscription),
      account && `signed in as ${subscriptionAccountLabel(provider, account)}`,
      PLAN_SETUP.signInRequired,
    );
    if (line) lines.push(line);
  }

  for (const plan of CODING_PLAN_SUBSCRIPTIONS) {
    const status = access.codingPlans[plan.usageRoute];
    const line = formatModelPreferenceLine(
      plan.displayName,
      status.preferred,
      status.keySet ? PLAN_SETUP.keyConfigured : undefined,
      PLAN_SETUP.keyRequired,
    );
    if (line) lines.push(withUsage(line, codingPlanUsage.get(plan.usageRoute)));
  }

  lines.push(OTHERWISE_OWN_API_KEYS);

  const otherPersonalKeys = API_KEY_PROVIDER_IDS.filter(
    (provider) =>
      keyStatuses[provider] !== 'none' &&
      !CODING_PLAN_SUBSCRIPTIONS.some(
        (plan) => plan.exclusiveCredential && plan.apiProvider === provider,
      ),
  );
  if (otherPersonalKeys.length > 0) {
    lines.push(
      `Other API keys: ${otherPersonalKeys.map((provider) => providerDisplayName(provider)).join(', ')}`,
    );
  }
  return lines;
});
