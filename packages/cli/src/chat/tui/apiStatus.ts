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
import { OWN_API_KEYS } from '@ui/copy/modelAccess';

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
    `Otherwise: ${OWN_API_KEYS.label}`,
  ];
});

/**
 * Build one model-preference status line, or undefined when there is nothing
 * to show (neither preferred nor configured).
 */
function formatModelPreferenceLine(
  label: string,
  preferred: boolean,
  configReady: boolean,
  missingMessage: string,
  configStatus: string,
): string | undefined {
  if (!preferred && !configReady) return undefined;
  const status = preferred && !configReady ? missingMessage : configStatus;
  return joinFacts([
    `${label}: ${preferred ? 'preferred' : 'not preferred'}`,
    status,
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
    (plan) => {
      const status = access.codingPlans[plan.usageRoute];
      return Effect.map(
        status.keySet
          ? subscriptionUsage(stores, plan.usageRoute)
          : Effect.undefined,
        (usage) => [plan.usageRoute, usage] as const,
      );
    },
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
      account !== undefined,
      'sign in required',
      account
        ? `signed in as ${subscriptionAccountLabel(provider, account)}`
        : 'signed out',
    );
    if (line) lines.push(line);
  }

  for (const plan of CODING_PLAN_SUBSCRIPTIONS) {
    const status = access.codingPlans[plan.usageRoute];
    const line = formatModelPreferenceLine(
      plan.displayName,
      status.preferred,
      status.keySet,
      'key required',
      status.keySet ? 'key configured' : 'key not configured',
    );
    if (line) lines.push(withUsage(line, codingPlanUsage.get(plan.usageRoute)));
  }

  lines.push(`Otherwise: ${OWN_API_KEYS.label}`);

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
