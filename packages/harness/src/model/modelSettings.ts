/**
 * Every setting model access reads, read once into one value. A binding, a
 * model switch's acceptance, the helper model and the picker's route facts
 * take a {@link ModelSettings}; nothing beneath them reads a store.
 */
import { Array as Arr, Effect, Struct } from 'effect';

import {
  hasUsableApiKey,
  type PlanRoute,
  type ReasoningEffort,
  type RegionalProviderId,
  type RouteFacts,
  type SecretsFailed,
} from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { readSubscriptionStatus, Secrets } from '@platform/secrets';
import {
  SUBSCRIPTION_ROUTES,
  type SubscriptionAuthProvider,
} from '@shared/model/subscriptionAuth';
import {
  Settings,
  StateReadFailed,
  type SettingsStores,
} from '@shared/config/settings';
import { type DeclinableUsageRoute } from '@shared/schemas';
import {
  PROVIDER_ENDPOINT_SETTINGS,
  PROVIDER_REGION_SETTINGS,
} from '@shared/state/providerSettings';

import { reasoningEffortOverrides } from './reasoningLevel';
import { SubscriptionPreference } from './subscriptionAccess';
import {
  CHATGPT_CODEX_CONTEXT_WINDOW_SETTING,
  GLM_CODING_PLAN_SETTING,
  KIMI_CODE_PREFER_SETTING,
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
  /** A Kimi Code console key is stored. */
  readonly kimiCodeKey: boolean;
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
export const readEndpointFacts = Effect.fn('readEndpointFacts')(function* (
  stores: SettingsStores,
): Effect.fn.Return<
  Pick<RouteFacts, 'endpoints' | 'chinaPlatforms'>,
  StateReadFailed
> {
  const [endpoints, regions] = yield* Effect.all(
    [
      Effect.forEach(
        PROVIDER_ENDPOINT_SETTINGS,
        (row) =>
          Effect.map(
            Settings.get(stores, row),
            (url) => [row.id, url] as const,
          ),
        { concurrency: 'unbounded' },
      ),
      Effect.forEach(
        PROVIDER_REGION_SETTINGS,
        (row) =>
          Effect.map(
            Settings.get(stores, row),
            (china) => [row.provider, china] as const,
          ),
        { concurrency: 'unbounded' },
      ),
    ],
    { concurrency: 'unbounded' },
  );
  return {
    endpoints: Object.fromEntries(
      endpoints.flatMap(([id, url]) =>
        url ? [[id, baseUrl(url)] as const] : [],
      ),
    ),
    chinaPlatforms: regions.flatMap(([id, china]) => (china ? [id] : [])),
  };
});

/**
 * A custom endpoint as a base URL without trailing slashes. The protocol is
 * the one written (a local OpenAI-compatible server speaks plain `http:`);
 * a bare `host/path` is called over `https:`.
 */
function baseUrl(input: string): string {
  const parsed = URL.parse(input.includes('://') ? input : `https://${input}`);
  if (!parsed)
    return `https://${input.replace(/^https?:\/\//, '')}`.replace(/\/+$/, '');
  return `${parsed.protocol}//${parsed.host}${parsed.pathname}`.replace(
    /\/+$/,
    '',
  );
}

/**
 * Read every model-access setting from `stores` and the process
 * {@link Secrets}, once. A subscription is on when it names an account in
 * use and its preference is not turned off. The account's session is the
 * route's credential, read when a model binds there, so a session the
 * provider ended, or an account list that cannot be read, fails that bind
 * with a sign-in prompt rather than reading as off, which would bill the
 * user's API key unasked.
 */
export const readModelSettings = Effect.fn('readModelSettings')(function* (
  stores: SettingsStores,
): Effect.fn.Return<
  ModelSettings,
  StateReadFailed | SecretsFailed,
  Secrets | SubscriptionAccounts
> {
  const secrets = yield* Secrets;
  const accounts = yield* SubscriptionAccounts;
  const subscriptionOn = (provider: SubscriptionAuthProvider) =>
    SubscriptionPreference.get(provider, stores)
      ? Effect.map(
          readSubscriptionStatus(accounts, SUBSCRIPTION_ROUTES[provider]),
          (status) => status === undefined || status.active !== undefined,
        )
      : Effect.succeed(false);
  const chatgpt = yield* subscriptionOn('chatgpt');
  const grok = yield* subscriptionOn('grok');
  // One read decides both the route and how an unreadable key fails.
  const preferKimiCode = yield* Settings.get(stores, KIMI_CODE_PREFER_SETTING);
  const [{ glm, kimiCodeKey, endpoints, ...route }, rest, wire] =
    yield* Effect.all(
      [
        Effect.all(
          {
            glm: Settings.get(stores, GLM_CODING_PLAN_SETTING),
            // Under the Kimi Code preference the key picks the billing route,
            // so an unreadable one fails the read rather than routing to the
            // pay-per-token key. Otherwise it reads as absent and warns, the
            // rule the picker applies to every key status.
            kimiCodeKey: hasUsableApiKey(secrets, 'kimiCode').pipe(
              Effect.catchTag('SecretsFailed', (failure) =>
                preferKimiCode
                  ? Effect.fail(failure)
                  : Effect.logWarning(
                      'Failed to read Kimi Code API key status; treating it as unavailable.',
                    ).pipe(
                      Effect.annotateLogs({ data: failure.cause }),
                      Effect.as(false),
                    ),
              ),
            ),
            // Stored in thousands of tokens; this is its only reader.
            chatgptContextWindow: Effect.map(
              Settings.get(stores, CHATGPT_CODEX_CONTEXT_WINDOW_SETTING),
              (thousands) =>
                thousands === null ? undefined : thousands * 1000,
            ),
            endpoints: readEndpointFacts(stores),
          },
          { concurrency: 'unbounded' },
        ),
        Effect.all({
          reasoningLevels: reasoningEffortOverrides(stores.globalState),
          automaticRetries: Settings.get(
            stores,
            MODEL_RETRY_MAX_ATTEMPTS_SETTING,
          ),
        }),
        Effect.all({
          serverState: Settings.get(
            stores,
            GOOGLE_INTERACTIONS_SERVER_STATE_SETTING,
          ),
          fastTier: Settings.get(stores, OPENAI_FAST_TIER_SETTING),
          webSocket: Settings.get(stores, WEBSOCKET_OPENAI_SETTING),
        }),
      ],
      { concurrency: 'unbounded' },
    );
  const on = {
    'chatgpt-subscription': chatgpt,
    'xai-subscription': grok,
    'kimi-code-subscription': preferKimiCode && kimiCodeKey,
    'glm-coding-plan-subscription': glm,
  } satisfies Record<PlanRoute, boolean>;
  return {
    route: {
      ...route,
      ...endpoints,
      plans: Struct.keys(on).filter((plan) => on[plan]),
    },
    kimiCodeKey,
    wire,
    ...rest,
  };
});

/**
 * The host route facts under the routes a run declined (a retry the user
 * answered with their own key): a declined plan reads as off for that run
 * without touching the user's preference.
 */
export function routeFactsFor(
  settings: Pick<ModelSettings, 'route'>,
  declined: readonly DeclinableUsageRoute[],
): RouteFacts {
  return {
    ...settings.route,
    plans: Arr.difference(settings.route.plans, declined),
  };
}
