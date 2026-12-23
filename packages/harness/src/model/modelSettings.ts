/**
 * Every setting model access reads, read once into one value. A binding, a
 * model switch's acceptance, the helper model and the picker's route facts
 * take a {@link ModelSettings}; nothing beneath them reads a store.
 */
import { Effect, Struct } from 'effect';

import {
  hasUsableApiKey,
  type KeyPlanRoute,
  PLAN_ROUTES,
  type PlanRoute,
  type ReasoningEffort,
  type RegionalProviderId,
  type RouteFacts,
  type SessionPlanRoute,
} from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { readSubscriptionStatus, Secrets } from '@platform/secrets';
import { subscriptionOn } from '@shared/model/subscriptionAuth';
import {
  AppState,
  type ConfigProvider,
  Settings,
  type StateReadFailed,
} from '@shared/config/settings';
import {
  customEndpoint,
  PROVIDER_ENDPOINT_SETTINGS,
  PROVIDER_REGION_SETTINGS,
} from '@shared/state/providerSettings';

import { reasoningEffortOverrides } from './reasoningLevel';
import {
  PLAN_SETTINGS,
  MODEL_RETRY_MAX_ATTEMPTS_SETTING,
  WEBSOCKET_OPENAI_SETTING,
  GOOGLE_INTERACTIONS_SERVER_STATE_SETTING,
  OPENAI_FAST_TIER_SETTING,
} from '@shared/state/stateSettings';

type AssertNever<T extends never> = T;

/**
 * The region toggles cover the catalog exactly: every regional provider has
 * one, and none names another provider. The error names the provider ids on
 * either side that lack their counterpart.
 */
type _RegionRowsCoverTheCatalog = AssertNever<
  | Exclude<
      RegionalProviderId,
      (typeof PROVIDER_REGION_SETTINGS)[number]['provider']
    >
  | Exclude<
      (typeof PROVIDER_REGION_SETTINGS)[number]['provider'],
      RegionalProviderId
    >
>;

/** The model-access settings, as one read found them. */
export interface ModelSettings {
  /** The host half of the route facts, before a run declines any route. */
  readonly route: RouteFacts;
  /** Whether the selected account is signed in, or undefined if unreadable. */
  readonly signedIn: Readonly<Record<SessionPlanRoute, boolean | undefined>>;
  /** The user's saved reasoning effort per model reference. */
  readonly reasoningLevels: Readonly<Record<string, ReasoningEffort>>;
  /** Automatic retries after a failed attempt. */
  readonly automaticRetries: number;
  /** The vendor knobs a binding sends. */
  readonly wire: {
    readonly serverState: boolean;
    readonly fastTier: boolean;
    readonly webSocket: boolean;
  };
}

/**
 * The route's endpoint facts as the user set them: a custom endpoint per
 * provider and the regional providers switched to their China platform.
 * Which URL a provider then takes is llm's decision (`decideModelRoute`).
 */
export function readEndpointFacts(
  config: ConfigProvider,
): Pick<RouteFacts, 'endpoints' | 'chinaPlatforms'> {
  return {
    endpoints: Object.fromEntries(
      PROVIDER_ENDPOINT_SETTINGS.flatMap((row) => {
        const url = Settings.get(config, row);
        return url ? [[row.id, customEndpoint(url)] as const] : [];
      }),
    ),
    chinaPlatforms: PROVIDER_REGION_SETTINGS.flatMap((row) =>
      Settings.get(config, row) ? [row.provider] : [],
    ),
  };
}

/**
 * Whether a key plan pays for its models: its switch is on. A switch a
 * person turned on stays on without the plan's key, and the bind then says
 * the key is missing instead of billing the per-token key. A switch left at
 * its default was nobody's choice, so it is on only once the key is there;
 * a key that cannot be read counts as there, and fails the bind.
 */
export const keyPlanOn = Effect.fn('keyPlanOn')(function* (
  config: ConfigProvider,
  route: KeyPlanRoute,
): Effect.fn.Return<boolean, never, Secrets> {
  const row = PLAN_SETTINGS[route];
  if (!Settings.get(config, row)) return false;
  if (config.get(row.key) !== undefined) return true;
  return yield* hasUsableApiKey(
    yield* Secrets,
    PLAN_ROUTES[route].provider,
  ).pipe(Effect.catchTag('SecretsFailed', () => Effect.succeed(true)));
});

/**
 * Read every model-access setting from `config`, the process's
 * {@link AppState} and its {@link Secrets}, once. The credential a plan
 * bills is read when a model binds there, so a session the provider ended, an
 * account list that cannot be read, or a missing plan key fails that bind
 * with what to do about it rather than reading as off, which would bill the
 * user's API key unasked.
 */
export const readModelSettings = Effect.fn('readModelSettings')(function* (
  config: ConfigProvider,
): Effect.fn.Return<
  ModelSettings,
  StateReadFailed,
  AppState | Secrets | SubscriptionAccounts
> {
  const accounts = yield* SubscriptionAccounts;
  const session = Effect.fnUntraced(function* (route: SessionPlanRoute) {
    const preferred = Settings.get(config, PLAN_SETTINGS[route]);
    // With the switch off, the accounts are not read.
    const status = preferred
      ? yield* readSubscriptionStatus(accounts, route)
      : { active: undefined };
    return {
      on: subscriptionOn(preferred, status),
      signedIn: status && status.active?.signedIn === true,
    };
  });
  const [chatgpt, grok, kimi, glm, reasoningLevels] = yield* Effect.all(
    [
      session('chatgpt-subscription'),
      session('xai-subscription'),
      keyPlanOn(config, 'kimi-code-subscription'),
      keyPlanOn(config, 'glm-coding-plan-subscription'),
      reasoningEffortOverrides,
    ],
    { concurrency: 'unbounded' },
  );
  const on = {
    'chatgpt-subscription': chatgpt.on,
    'xai-subscription': grok.on,
    'kimi-code-subscription': kimi,
    'glm-coding-plan-subscription': glm,
  } satisfies Record<PlanRoute, boolean>;
  return {
    route: {
      ...readEndpointFacts(config),
      plans: Struct.keys(on).filter((plan) => on[plan]),
    },
    signedIn: {
      'chatgpt-subscription': chatgpt.signedIn,
      'xai-subscription': grok.signedIn,
    },
    reasoningLevels,
    automaticRetries: Settings.get(config, MODEL_RETRY_MAX_ATTEMPTS_SETTING),
    wire: {
      serverState: Settings.get(
        config,
        GOOGLE_INTERACTIONS_SERVER_STATE_SETTING,
      ),
      fastTier: Settings.get(config, OPENAI_FAST_TIER_SETTING),
      webSocket: Settings.get(config, WEBSOCKET_OPENAI_SETTING),
    },
  };
});
