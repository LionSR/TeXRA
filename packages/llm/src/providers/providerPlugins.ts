/**
 * The model provider plugin manifest — the one list every model provider
 * belongs to. Each entry is a stable id plus plain data about the
 * provider, never its wire code: its own name, whether it takes an API key
 * and under which environment variable, the key patterns to redact, and
 * the protocol and default endpoint of each backend.
 *
 * Derived from this list: the provider display name, the API-key provider
 * order and API-key env names (`./apiProviders.ts`), default endpoints
 * (`decideModelRoute`). The app owns everything a user
 * sees about a provider beyond its name: key pages, picker grouping and the
 * setup assistant's probe models. The harness owns the settings over this
 * list (the custom-endpoint and region toggles, their keys and their control
 * copy), which it reads into `RouteFacts` (`endpoints`, `chinaPlatforms`).
 *
 * Rules: an id is persisted (the `apiKey.<id>` secret, model configs,
 * settings, a run's backend), so it never changes and is never reused.
 * Every llm-zoo `ModelProvider` has an entry (checked below). No
 * hooks, event channels or runtime registration: a plugin is data, read by
 * code at every startup. Plain data only — the settings webview imports the
 * derived names, so nothing here may pull in a Node or Effect module.
 */

import type { ModelProvider } from 'llm-zoo';

import type { TurnProtocolSchema } from '../protocol.js';

/**
 * OpenAI's own endpoint. Named because a route that lands on it is the one
 * the Responses WebSocket transport is known to serve: a per-model or
 * dashboard endpoint may not speak it at all.
 */
export const OPENAI_DEFAULT_ENDPOINT = 'https://api.openai.com/v1';

/** xAI's own endpoint, the one surface a Grok subscription's token serves. */
export const XAI_DEFAULT_ENDPOINT = 'https://api.x.ai/v1';

/** OpenAI-compatible base URL for the Kimi Code (Moonshot coding-subscription)
 *  coding endpoint, which the route decision and its endpoint both name. */
export const KIMI_CODE_BASE_URL = 'https://api.kimi.com/coding/v1';

/** A default endpoint that depends on the provider's region toggle. */
export interface RegionalBaseUrl {
  readonly china: string;
  readonly international: string;
}

/**
 * GLM's two platforms. Both serve Responses at /api/v1, for API and Coding
 * Plan keys alike (BigModel and Z.AI Codex guides), and a Coding Plan's quota
 * endpoint is on the same host (`planUsage.ts`).
 */
export const GLM_BASE_URLS = Object.freeze({
  china: 'https://open.bigmodel.cn/api/v1',
  international: 'https://api.z.ai/api/v1',
} as const satisfies RegionalBaseUrl);

/**
 * One model provider plugin, by what TeXRA does with it:
 * - `backend`: an llm-zoo provider a run binds to, over its own HTTP
 *   endpoint (a default base URL, or a China/international pair the region
 *   toggle picks), with a direct API key;
 * - `plan-key`: a coding plan's own key outside llm-zoo (`kimiCode`), read
 *   from its named variable;
 * - `unserved`: an llm-zoo provider whose models TeXRA does not serve.
 */
type ModelProviderPlugin = {
  /** Stable, persisted identifier: the llm-zoo provider or API-key id. */
  readonly id: string;
  readonly displayName: string;
} & (
  | ({ readonly keyPatterns: readonly [string, ...string[]] } & (
      | {
          readonly kind: 'backend';
          readonly turnProtocol: typeof TurnProtocolSchema.Type;
          readonly baseUrl: string | RegionalBaseUrl;
        }
      | { readonly kind: 'plan-key'; readonly apiKeyEnvName: string }
    ))
  | { readonly kind: 'unserved' }
);

const SK_KEYS = [String.raw`sk-[A-Za-z0-9_-]{12,}`] as const;

/** Every model provider, in display order. */
const MANIFEST = [
  {
    id: 'openai',
    displayName: 'OpenAI',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: SK_KEYS,
    baseUrl: OPENAI_DEFAULT_ENDPOINT,
  },
  {
    id: 'anthropic',
    displayName: 'Anthropic',
    kind: 'backend',
    turnProtocol: 'anthropic-messages',
    keyPatterns: SK_KEYS,
    baseUrl: 'https://api.anthropic.com',
  },
  {
    id: 'google',
    displayName: 'Google',
    kind: 'backend',
    turnProtocol: 'google-interactions',
    keyPatterns: [
      String.raw`AIza[A-Za-z0-9_-]{20,}`,
      String.raw`AQ\.[A-Za-z0-9._-]{20,}`,
    ],
    baseUrl: 'https://generativelanguage.googleapis.com',
  },
  {
    id: 'xai',
    displayName: 'xAI',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: [String.raw`xai-[A-Za-z0-9_-]{12,}`],
    baseUrl: XAI_DEFAULT_ENDPOINT,
  },
  {
    id: 'deepseek',
    displayName: 'DeepSeek',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: SK_KEYS,
    baseUrl: 'https://api.deepseek.com',
  },
  {
    id: 'moonshot',
    displayName: 'Moonshot',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: SK_KEYS,
    // Kimi Code models never reach this: their coding baseUrl wins as the
    // per-model override.
    baseUrl: {
      china: 'https://api.moonshot.cn/v1',
      international: 'https://api.moonshot.ai/v1',
    },
  },
  {
    id: 'dashscope',
    displayName: 'Qwen',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: SK_KEYS,
    baseUrl: {
      china: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      international: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    },
  },
  {
    id: 'minimax',
    displayName: 'MiniMax',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: SK_KEYS,
    baseUrl: {
      china: 'https://api.minimax.cn/v1',
      international: 'https://api.minimax.io/v1',
    },
  },
  {
    id: 'glm',
    displayName: 'GLM',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    // An id and a secret joined by a dot, with no prefix.
    keyPatterns: [String.raw`[0-9A-Fa-f]{32}\.[A-Za-z0-9]{12,}`],
    baseUrl: GLM_BASE_URLS,
  },
  {
    id: 'meta',
    displayName: 'Meta',
    kind: 'backend',
    turnProtocol: 'openai-responses',
    keyPatterns: SK_KEYS,
    baseUrl: 'https://api.meta.ai/v1',
  },
  {
    id: 'kimiCode',
    displayName: 'Kimi Code',
    kind: 'plan-key',
    keyPatterns: SK_KEYS,
    apiKeyEnvName: 'KIMI_CODE_API_KEY',
  },
  {
    id: 'copilot',
    displayName: 'Copilot',
    kind: 'unserved',
  },
  {
    id: 'others',
    displayName: 'Others',
    kind: 'unserved',
  },
] as const satisfies readonly ModelProviderPlugin[];

const keyProviders = MANIFEST.filter(
  (provider) => provider.kind !== 'unserved',
);

/** Ids of the providers users can configure a direct API key for. */
export type ApiKeyProviderId = Extract<
  (typeof MANIFEST)[number],
  { readonly kind: 'backend' | 'plan-key' }
>['id'];

/**
 * Provider IDs where users can configure direct API keys — the single source
 * for direct key-provider enumeration, derived from the plugin manifest.
 * Order = display order in the settings key rows.
 */
export const API_KEY_PROVIDER_IDS: readonly ApiKeyProviderId[] = Object.freeze(
  keyProviders.map((provider) => provider.id),
);

/**
 * Any provider's API key, as one regular expression source with no anchors
 * and no flags: a log redactor wraps it in word boundaries and makes it
 * global, an input check anchors it.
 */
export const API_KEY_PATTERN_SOURCE = [
  ...new Set(keyProviders.flatMap((provider) => provider.keyPatterns)),
].join('|');

/** Providers with a China and an international platform. */
export type RegionalProviderId = Extract<
  (typeof MANIFEST)[number],
  { readonly baseUrl: RegionalBaseUrl }
>['id'];

/**
 * The protocol each provider a run's conversation can be bound to (its
 * backend) serves that conversation on, keyed by plugin id.
 */
export const BACKEND_PROTOCOLS = Object.freeze(
  // cast: each backend contributes its own id and protocol as one entry.
  Object.fromEntries(
    MANIFEST.filter((provider) => provider.kind === 'backend').map(
      ({ id, turnProtocol }) => [id, turnProtocol] as const,
    ),
  ) as {
    [
      P in Extract<(typeof MANIFEST)[number], { kind: 'backend' }> as P['id']
    ]: P['turnProtocol'];
  },
);

/** A provider a run's conversation can be bound to: its backend. */
export type BackendProviderId = keyof typeof BACKEND_PROTOCOLS;

/** Look up a provider plugin by id. */
export function findModelProviderPlugin(
  id: string,
): ModelProviderPlugin | undefined {
  return MANIFEST.find((plugin) => plugin.id === id);
}

/**
 * A provider's own name, the one people know it by, falling back to the id
 * when the id names no provider plugin.
 */
export function providerDisplayName(provider: string): string {
  return findModelProviderPlugin(provider)?.displayName ?? provider;
}

type AssertNever<T extends never> = T;

/**
 * Every llm-zoo provider is a backend (served, with its endpoint, key and,
 * through `BACKEND_PROTOCOLS`, its protocol) or unserved (`copilot`,
 * `others`): a new llm-zoo release's provider fails here, naming its id,
 * until that is decided, instead of vanishing from the picker.
 */
type _EveryModelProviderIsDecided = AssertNever<
  Exclude<
    `${ModelProvider}`,
    Extract<
      (typeof MANIFEST)[number],
      { readonly kind: 'backend' | 'unserved' }
    >['id']
  >
>;
