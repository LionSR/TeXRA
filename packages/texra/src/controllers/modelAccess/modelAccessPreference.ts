/**
 * Whether a subscription or a coding plan pays for its models: the one read
 * of every such preference with the credential it needs, and the one
 * operation that turns one on or off. Every host calls these and words the
 * outcome itself.
 */
// Third-party imports
import { Effect } from 'effect';

// Local imports - harness and llm
import { type ConfigProvider, Secrets } from '@texra-ai/worldline/plugins';
import { keyPlanOn } from '@texra-ai/worldline/host';
import {
  isSubscriptionAuthProvider,
  SUBSCRIPTION_ROUTES,
} from '@texra-ai/worldline/schemas';
import { hasUsableApiKey, type KeyPlanRoute } from '@texra-ai/llm';

// Local imports - app
import {
  CODING_PLAN_SUBSCRIPTIONS,
  codingPlanForUsageRoute,
  type CodingPlanSubscription,
} from '@texra/shared/model/codingPlans';
import type { SubscriptionAuthStatus } from '@texra/shared/model/subscriptionAuthStatus';
import {
  subscriptionAuthStatuses,
  subscriptionCoordinator,
  type SubscriptionProviderId,
  writePlanPreference,
} from './subscriptionProviders';

/** What a model-access preference belongs to: a sign-in subscription or the
 *  route of a coding plan a provider key pays through. */
type ModelAccessProviderId = SubscriptionProviderId | KeyPlanRoute;

/** Every model-access preference, with the credential each one needs. */
export interface ModelAccessStatus {
  /** Each sign-in subscription's session and preference, by provider. */
  readonly subscriptions: Readonly<
    Record<SubscriptionProviderId, SubscriptionAuthStatus>
  >;
  /** Whether each coding plan is on (`keyPlanOn`) and whether its provider
   *  key is set, by the plan's route. */
  readonly codingPlans: Readonly<
    Record<KeyPlanRoute, { readonly on: boolean; readonly keySet: boolean }>
  >;
}

/** Whether a coding plan's provider key is set. */
const planKeySet = (plan: CodingPlanSubscription) =>
  Effect.flatMap(Secrets, (secrets) =>
    hasUsableApiKey(secrets, plan.apiProvider),
  );

/**
 * Whether each coding plan is on, by its switch's setting key: what a
 * settings list shows for the switch. The stored value alone can say on for
 * a plan whose key is missing (`keyPlanOn`).
 */
export const codingPlanSwitches = Effect.fn('codingPlanSwitches')(function* (
  config: ConfigProvider,
) {
  const switches = yield* Effect.forEach(
    CODING_PLAN_SUBSCRIPTIONS,
    ({ preference, usageRoute }) =>
      Effect.map(
        keyPlanOn(config, usageRoute),
        (on) => [preference.key, on] as const,
      ),
    { concurrency: 'unbounded' },
  );
  return Object.fromEntries<boolean>(switches);
});

/**
 * Read every model-access preference. A credential that cannot be read fails
 * the read: it is neither set nor missing.
 */
export const readModelAccessStatus = Effect.fn('readModelAccessStatus')(
  function* (config: ConfigProvider) {
    const [subscriptions, codingPlanEntries] = yield* Effect.all(
      [
        subscriptionAuthStatuses(config),
        Effect.forEach(
          CODING_PLAN_SUBSCRIPTIONS,
          Effect.fnUntraced(function* (plan) {
            const keySet = yield* planKeySet(plan);
            const on = yield* keyPlanOn(config, plan.usageRoute);
            return [plan.usageRoute, { on, keySet }] as const;
          }),
          { concurrency: 'unbounded' },
        ),
      ] as const,
      { concurrency: 'unbounded' },
    );
    const codingPlans =
      // cast: one entry per coding plan, so the plan routes are the record's keys.
      Object.fromEntries(codingPlanEntries) as ModelAccessStatus['codingPlans'];
    return { subscriptions, codingPlans } satisfies ModelAccessStatus;
  },
);

/**
 * How {@link setModelAccessPreference} ended. `needs-sign-in` and
 * `needs-key` wrote nothing: the preference cannot pay for a request without
 * its credential, so the host gets the credential first (its sign-in, which
 * turns the preference on when it succeeds, or its way to add a key).
 */
type ModelAccessPreferenceOutcome =
  | 'enabled'
  | 'disabled'
  | 'needs-sign-in'
  | 'needs-key';

/** What a written preference reads as. */
const written = (enabled: boolean): ModelAccessPreferenceOutcome =>
  enabled ? 'enabled' : 'disabled';

/**
 * {@link setModelAccessPreference} for a coding plan the caller already
 * holds: the settings write path, which meets a plan as its switch's row and
 * needs no subscription account to write it.
 */
export const setCodingPlanPreference = Effect.fn('setCodingPlanPreference')(
  function* (
    config: ConfigProvider,
    plan: CodingPlanSubscription,
    enabled: boolean,
  ) {
    if (enabled && !(yield* planKeySet(plan))) {
      return 'needs-key' satisfies ModelAccessPreferenceOutcome;
    }
    yield* writePlanPreference(config, plan.usageRoute, enabled);
    return written(enabled);
  },
);

/**
 * Turn one model-access preference on or off, and announce
 * `modelAccessChanged` when it was written. Turning one off always writes.
 * Turning one on writes only when its credential is there: a subscription
 * that is signed in, a coding plan whose provider key is set.
 */
export const setModelAccessPreference = Effect.fn('setModelAccessPreference')(
  function* (
    config: ConfigProvider,
    provider: ModelAccessProviderId,
    enabled: boolean,
  ) {
    if (isSubscriptionAuthProvider(provider)) {
      const coordinator = yield* subscriptionCoordinator(provider);
      if (
        enabled &&
        (yield* coordinator.getStatus()).active?.signedIn !== true
      ) {
        return 'needs-sign-in' satisfies ModelAccessPreferenceOutcome;
      }
      yield* writePlanPreference(
        config,
        SUBSCRIPTION_ROUTES[provider],
        enabled,
      );
      return written(enabled);
    }
    return yield* setCodingPlanPreference(
      config,
      codingPlanForUsageRoute(provider),
      enabled,
    );
  },
);
