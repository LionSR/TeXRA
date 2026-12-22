/**
 * The one decision of which route serves a model's next request. The picker,
 * the run binding and the run's backend all read {@link decideModelRoute}
 * over the same {@link RouteFacts}, and carry the decided {@link ModelRoute}
 * instead of re-asking any of its questions.
 *
 * The decision is pure. The host reads its facts once (its settings, its
 * secret store); the per-call facts (a resumed conversation's format) are the
 * caller's. Precedence: the ChatGPT and Grok subscriptions, then the direct
 * provider key, which may pay through Kimi Code or the GLM Coding Plan.
 *
 * The decision names the route's endpoint too, as an explicit URL: the
 * package binds a model to a stated deployment, never an SDK default. A
 * subscription token is accepted only at its own surface, so the ChatGPT
 * plan goes to the public Responses API its token is issued for and the Grok
 * plan to xAI's API, never to the user's endpoint. A key route
 * takes the coding endpoint when Kimi Code pays, else the user's endpoint
 * for the provider, else the provider plugin's default
 * (`../providers/providerPlugins.ts`): for a regional one, the platform the
 * facts pick, else its international one. A GLM Coding Plan key takes its
 * region's Responses endpoint, the same one an API key does, and gives way
 * to a user endpoint, which the plan's key is not issued for.
 *
 * The Moonshot models llm-zoo flags `kimiSubscription` take the Kimi Code
 * endpoint while that plan is on; their wire ID differs there
 * (`kimi-k3.1-pro` becomes `k3.1-pro`).
 */
import { Array as Arr, Option, absurd } from 'effect';
import { ModelProvider, type ModelConfig, type ReasoningMode } from 'llm-zoo';

import { PLAN_ROUTES, type PlanRoute } from '../errors.js';
import { isApiProvider } from '../providers/apiProviders.js';
import {
  type ApiKeyProviderId,
  findModelProviderPlugin,
  KIMI_CODE_BASE_URL,
  OPENAI_DEFAULT_ENDPOINT,
  type RegionalProviderId,
  XAI_DEFAULT_ENDPOINT,
} from '../providers/providerPlugins.js';

/** A plan a direct provider key pays through (its credential is a `key`). */
export type KeyPlanRoute = {
  [P in PlanRoute]: (typeof PLAN_ROUTES)[P]['credential'] extends 'key'
    ? P
    : never;
}[PlanRoute];

/** A plan a signed-in subscription session pays through (its credential is
 *  a `session`). */
export type SessionPlanRoute = Exclude<PlanRoute, KeyPlanRoute>;

/** The facts a route reads, and nothing else. */
export interface RouteFacts {
  /** The reasoning mode the request asks for, if any. */
  readonly mode?: ReasoningMode;
  /**
   * The plans enabled for this request after any declines. A plan still
   * applies if its account needs to sign in again or its key is missing.
   */
  readonly plans: readonly PlanRoute[];
  /**
   * The endpoint the user set per provider id. A provider absent here takes
   * its plugin's default.
   */
  readonly endpoints: Readonly<Partial<Record<string, string>>>;
  /** The regional providers whose China platform the user picked; every
   *  other regional provider takes its international one. */
  readonly chinaPlatforms: readonly RegionalProviderId[];
}

/**
 * The facts under which a model takes its own key at its default endpoint:
 * no plan is on and the host names no endpoint.
 */
export const OWN_KEY_ROUTE_FACTS: RouteFacts = Object.freeze({
  plans: Object.freeze([]),
  endpoints: Object.freeze({}),
  chinaPlatforms: Object.freeze([]),
});

/**
 * The route a model's next request takes, decided by {@link decideModelRoute}.
 * A route that bills a credential names its kind (a signed-in `session`, or
 * an `api-key`) and the plan it pays through (`plan`; none for a key paid
 * per token), so the billing route is `plan ?? 'api-key'` on either.
 */
export type ModelRoute =
  | {
      readonly kind: 'session';
      readonly plan: 'chatgpt-subscription';
      readonly endpoint: string;
      /** The input window: the user's override, else what the Codex backend grants. */
      readonly contextWindow: number;
    }
  | {
      readonly kind: 'session';
      readonly plan: Exclude<SessionPlanRoute, 'chatgpt-subscription'>;
      readonly endpoint: string;
    }
  | {
      readonly kind: 'api-key';
      readonly endpoint: string;
      readonly provider: ApiKeyProviderId;
      readonly plan: KeyPlanRoute | null;
    }
  /** No provider key can serve the model directly. */
  | { readonly kind: 'no-api-key' };

/** The routes that bill a credential: a key, or a session plan's sign-in. */
export type CredentialRoute = Exclude<ModelRoute, { kind: 'no-api-key' }>;

/**
 * Baseline input window, in tokens, granted to an OpenAI Responses
 * model on a ChatGPT subscription when llm-zoo has not recorded a
 * model-specific `codexSubscription` entry yet. Matches the Codex backend's
 * conservative 272K floor so compaction never overstates the budget; a
 * model-specific llm-zoo entry overrides it.
 */
const DEFAULT_CHATGPT_SUBSCRIPTION_CONTEXT_WINDOW = 272_000;

/** Whether a ChatGPT subscription and the Codex CLI run `config`: every
 *  OpenAI model. The Codex CLI's model choices are these. */
export function isCodexModel(config: ModelConfig): boolean {
  return config.provider === ModelProvider.OPENAI;
}

/** Whether the Claude Code CLI runs `config` for TeXRA: an Anthropic model
 *  TeXRA serves. The Claude Code CLI's model choices are these. */
export function isClaudeCodeModel(config: ModelConfig): boolean {
  return config.provider === ModelProvider.ANTHROPIC;
}

/**
 * The config fields of a route billed by subscription, not per token, over
 * the context window the caller resolved for that route. A covered route
 * bills no tier either: a long-prompt or fast-tier rate left on the config
 * would price a request the subscription paid for.
 */
function zeroCostAccessOverrides(contextWindow: number): {
  readonly inputPrice: 0;
  readonly outputPrice: 0;
  readonly contextWindow: number;
  readonly longContextPricing: undefined;
  readonly tiers: undefined;
} {
  return {
    inputPrice: 0,
    outputPrice: 0,
    contextWindow,
    longContextPricing: undefined,
    tiers: undefined,
  };
}

/**
 * A provider plugin's default endpoint: its one URL, or the platform
 * `facts` pick for a regional one; `undefined` for a provider with no HTTP
 * route.
 */
function pluginEndpoint(
  provider: string,
  facts: Pick<RouteFacts, 'chinaPlatforms'>,
): string | undefined {
  const plugin = findModelProviderPlugin(provider);
  if (plugin?.kind !== 'backend') return undefined;
  const { baseUrl } = plugin;
  if (typeof baseUrl === 'string') return baseUrl;
  return facts.chinaPlatforms.some((id) => id === provider)
    ? baseUrl.china
    : baseUrl.international;
}

/** The route `provider`'s own key takes, paid per token: the user's
 *  endpoint for it, else the plugin's default. */
export function ownKeyRoute(
  provider: string,
  facts: Pick<RouteFacts, 'endpoints' | 'chinaPlatforms'>,
): Extract<ModelRoute, { kind: 'api-key' | 'no-api-key' }> {
  const endpoint = facts.endpoints[provider] ?? pluginEndpoint(provider, facts);
  // A provider with no HTTP route of its own has no key route either.
  return isApiProvider(provider) && endpoint !== undefined
    ? { kind: 'api-key', endpoint, provider, plan: null }
    : { kind: 'no-api-key' };
}

/**
 * The route each plan gives `config` under `facts`, or `undefined` when the
 * plan does not take it. Keyed by every plan, so a new plan does not compile
 * until it says when it serves a model; read in key order, which is the
 * precedence: the subscriptions are preferences, so a model whose plans are
 * all off or ineligible takes its own key.
 */
const PLAN_DECISIONS = Object.freeze({
  // Pro requires a key. On a ChatGPT plan the agent manages persistence.
  'chatgpt-subscription': (config, facts) =>
    facts.plans.includes('chatgpt-subscription') &&
    facts.mode !== 'pro' &&
    isCodexModel(config)
      ? {
          kind: 'session',
          plan: 'chatgpt-subscription',
          endpoint: OPENAI_DEFAULT_ENDPOINT,
          contextWindow:
            config.codexSubscription?.contextWindow ??
            DEFAULT_CHATGPT_SUBSCRIPTION_CONTEXT_WINDOW,
        }
      : undefined,
  'xai-subscription': (config, facts) =>
    facts.plans.includes('xai-subscription') &&
    config.provider === ModelProvider.XAI
      ? {
          kind: 'session',
          plan: 'xai-subscription',
          endpoint: XAI_DEFAULT_ENDPOINT,
        }
      : undefined,
  'kimi-code-subscription': (config, facts) =>
    config.kimiSubscription === true &&
    facts.plans.includes('kimi-code-subscription')
      ? {
          kind: 'api-key',
          endpoint: KIMI_CODE_BASE_URL,
          provider: PLAN_ROUTES['kimi-code-subscription'].provider,
          plan: 'kimi-code-subscription',
        }
      : undefined,
  // A user endpoint outranks the plan's path; the plan's key
  // takes the endpoint an API key does.
  'glm-coding-plan-subscription': (config, facts) => {
    if (
      config.provider !== ModelProvider.GLM ||
      !facts.plans.includes('glm-coding-plan-subscription') ||
      facts.endpoints[ModelProvider.GLM]
    )
      return undefined;
    const endpoint = pluginEndpoint(config.provider, facts);
    return endpoint === undefined
      ? undefined
      : {
          kind: 'api-key',
          endpoint,
          provider: PLAN_ROUTES['glm-coding-plan-subscription'].provider,
          plan: 'glm-coding-plan-subscription',
        };
  },
} satisfies Record<
  PlanRoute,
  (config: ModelConfig, facts: RouteFacts) => ModelRoute | undefined
>);

/** Decide the route `config` takes under `facts`. Pure. */
export function decideModelRoute(
  config: ModelConfig,
  facts: RouteFacts,
): ModelRoute {
  const route = Arr.findFirst(Object.values(PLAN_DECISIONS), (decide) =>
    Option.fromNullishOr(decide(config, facts)),
  );
  return Option.getOrElse(route, () => ownKeyRoute(config.provider, facts));
}

/** Open-platform `id` to coding-endpoint wire ID. */
const KIMI_CODE_WIRE_MODEL_IDS: Readonly<Record<string, string>> = {
  'kimi-k3': 'k3',
  'kimi-k3.1-pro': 'k3.1-pro',
  'kimi-k3.1-pro-highspeed': 'k3.1-pro-highspeed',
};

/**
 * Conservative context budget on the coding endpoint: the Moderato tier serves
 * 256K for K3 and K3.1 Pro. The open-platform registry entries
 * advertise the full 1M, so cap them here: overstating the window breaks
 * compaction budgets for Moderato members.
 */
const KIMI_CODE_SUBSCRIPTION_CONTEXT_WINDOW = 262_144;

/**
 * The config `config` runs with on `route`. Every route with a plan is paid
 * by its subscription, so its per-token prices are zero; the ChatGPT plan
 * also takes its granted context window, and a Kimi model on
 * Kimi Code its coding wire id and tier window. The endpoint is not part of
 * it: the route itself names it.
 */
export function routeConfig(
  config: ModelConfig,
  route: ModelRoute,
): ModelConfig {
  if (!('plan' in route) || route.plan === null) return config;
  switch (route.plan) {
    case 'chatgpt-subscription': {
      const inputTokenLimit = Math.min(
        route.contextWindow,
        config.contextWindow,
      );
      return {
        ...config,
        ...zeroCostAccessOverrides(
          Math.min(
            inputTokenLimit + config.maxOutputTokens,
            config.contextWindow,
          ),
        ),
      };
    }
    case 'kimi-code-subscription': {
      const wireId = KIMI_CODE_WIRE_MODEL_IDS[config.id] ?? config.id;
      return {
        ...config,
        id: wireId,
        ...zeroCostAccessOverrides(
          Math.min(KIMI_CODE_SUBSCRIPTION_CONTEXT_WINDOW, config.contextWindow),
        ),
      };
    }
    case 'xai-subscription':
    case 'glm-coding-plan-subscription':
      return { ...config, ...zeroCostAccessOverrides(config.contextWindow) };
    default:
      return absurd(route.plan);
  }
}
