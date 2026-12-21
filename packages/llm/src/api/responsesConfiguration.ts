/**
 * The Responses protocol's vendor rules: the vendors that serve OpenAI's
 * format on their own endpoints (DeepSeek, Kimi, GLM, DashScope, MiniMax),
 * OpenAI and xAI on theirs, and the ChatGPT subscription's Codex backend.
 */
import { absurd, Number as Num } from 'effect';
import { ModelProvider } from 'llm-zoo';

import { codexBackendModelId } from '../models/modelRoute.js';
import {
  type BACKEND_PROTOCOLS,
  type BackendProviderId,
  OPENAI_DEFAULT_ENDPOINT,
} from '../providers/providerPlugins.js';
import type { Facts } from './configuration.js';
import type { OpenAIResponsesConfiguration } from '../turn.js';

/**
 * OpenAI's own endpoint (the API or a ChatGPT plan) accepts
 * `prompt_cache_key` and `developer` messages mid-run.
 */
export const onOpenAiEndpoint = (
  configuration: Pick<
    OpenAIResponsesConfiguration,
    'requestDialect' | 'deployment'
  >,
): boolean =>
  configuration.requestDialect.kind === 'chatgpt' ||
  (configuration.requestDialect.kind === 'openai' &&
    configuration.deployment.endpoint === OPENAI_DEFAULT_ENDPOINT);

/** The request fields a vendor route sets for itself. */
interface VendorFields extends Pick<
  OpenAIResponsesConfiguration,
  'supportsForcedToolChoice'
> {
  readonly stores: boolean;
  readonly temperature: number | null;
  readonly reasoning: OpenAIResponsesConfiguration['defaults']['reasoning'];
}

/**
 * The Responses route of a vendor serving OpenAI's format on its own
 * endpoint: stateless unless the vendor stores and chains, no background,
 * socket, files or token count, and only the request fields it documents.
 */
function vendorRoute(
  { base, controls, acceptedEfforts }: Facts,
  fields: VendorFields,
): OpenAIResponsesConfiguration {
  return {
    ...base,
    protocol: 'openai-responses',
    background: false,
    supportsDocumentInput: false,
    supportsAudioInput: false,
    allowedReasoningEfforts: acceptedEfforts,
    continuationInheritsInstructions: false,
    supportsForcedToolChoice: fields.supportsForcedToolChoice,
    requestDialect: { kind: 'compatible' },
    defaults: {
      maxOutputTokens: controls.maxOutputTokens,
      temperature: fields.temperature,
      store: fields.stores,
      reasoning: fields.reasoning,
      serviceTier: null,
    },
  };
}

/** A reasoning request that names only its effort. */
const effortOnly = (
  effort:
    | OpenAIResponsesConfiguration['allowedReasoningEfforts'][number]
    | null,
) => ({ effort, mode: null, summary: null });

/**
 * The Responses route of OpenAI, xAI and Meta on their own endpoints, and of
 * the ChatGPT subscription's Codex backend.
 */
function firstPartyResponses(facts: Facts): OpenAIResponsesConfiguration {
  const { base, config, controls, route, options, client, effort } = facts;
  const reasoning =
    config.reasoning === undefined
      ? null
      : { effort, mode: options.reasoning.mode, summary: 'auto' as const };
  switch (route.plan) {
    case 'chatgpt-subscription': {
      // OpenAI's token sharing: the public Responses API under a ChatGPT plan's
      // rules. A request is stateless and streamed (`store: false`, no
      // `previous_response_id`), takes no temperature or output limit, has no
      // background mode and no WebSocket (OpenAI documents its requests as HTTP
      // streams), and takes function tools only inside a namespace; the plan's
      // token reaches no Files API either.
      return {
        ...base,
        requestedModel: codexBackendModelId(config),
        protocol: 'openai-responses',
        background: false,
        // The plan's backend takes no input files.
        supportsDocumentInput: false,
        supportsAudioInput: false,
        allowedReasoningEfforts: facts.acceptedEfforts,
        continuationInheritsInstructions: false,
        // OpenAI documents no `tool_choice` for a namespaced function.
        supportsForcedToolChoice: false,
        requestDialect: { kind: 'chatgpt', toolNamespace: client.id },
        defaults: {
          maxOutputTokens: null,
          temperature: null,
          store: false,
          reasoning,
          serviceTier: null,
        },
      };
    }
    // The other plans bill the provider's own API, whose request this is.
    case 'xai-subscription':
    case 'kimi-code-subscription':
    case 'glm-coding-plan-subscription':
    case null:
      break;
    default:
      return absurd(route);
  }
  // xAI stores and chains too, but has no background mode or summary
  // control; a chained request reuses the stored instructions.
  const xai = config.provider === ModelProvider.XAI;
  // Only a GPT-family model is submitted in the background; another model on
  // this case (OpenAI's o3 and chat-latest, Meta's) streams in the foreground.
  // llm-zoo carries no capability for background mode, so the id decides.
  return {
    ...base,
    protocol: 'openai-responses',
    background: !xai && config.id.toLowerCase().startsWith('gpt'),
    supportsDocumentInput: config.capabilities.supportsNativePdf,
    // Other providers may accept audio through a different protocol. Only
    // OpenAI documents the inline Responses audio format used here.
    supportsAudioInput:
      config.provider === ModelProvider.OPENAI &&
      config.capabilities.supportsNativeAudio,
    allowedReasoningEfforts: facts.acceptedEfforts,
    continuationInheritsInstructions: xai,
    supportsForcedToolChoice: true,
    requestDialect: {
      kind: 'openai',
      // Only standard GPT-6 requests to the public API support changes
      // between responses. The catalog identifies models with a hosted clock.
      ...(config.provider === ModelProvider.OPENAI &&
        route.endpoint === OPENAI_DEFAULT_ENDPOINT &&
        /^gpt-6[.-]/.test(config.id) &&
        options.reasoning.mode !== 'pro' && {
          reasoningUpdates: config.modes?.includes('persistent')
            ? 'persistent'
            : 'effort',
        }),
    },
    defaults: {
      maxOutputTokens: controls.maxOutputTokens,
      // An OpenAI reasoning model refuses a temperature even at effort `none`.
      temperature:
        config.provider === ModelProvider.OPENAI &&
        config.reasoning !== undefined
          ? null
          : controls.temperature,
      // Stored server-side, which `previous_response_id` chaining and
      // background submission read; the Codex case above is stateless.
      store: true,
      reasoning:
        reasoning === null || !xai
          ? reasoning
          : { ...reasoning, summary: null },
      serviceTier: options.fastTier && config.tiers?.fast ? 'fast' : null,
    },
  };
}

/** A provider whose backend serves the Responses protocol. */
type ResponsesProviderId = {
  [
    P in BackendProviderId
  ]: (typeof BACKEND_PROTOCOLS)[P] extends 'openai-responses' ? P : never;
}[BackendProviderId];

/**
 * Each Responses provider's route. Keyed by every provider whose backend
 * serves Responses, so a provider added to `BACKEND_PROTOCOLS` does not
 * compile until its row says which route it binds.
 */
const RESPONSES_ROUTES: {
  readonly [P in ResponsesProviderId]: (
    facts: Facts,
  ) => OpenAIResponsesConfiguration;
} = {
  openai: firstPartyResponses,
  xai: firstPartyResponses,
  meta: firstPartyResponses,
  // `none` turns thinking off. DeepSeek ignores temperature while thinking.
  deepseek: (facts) =>
    vendorRoute(facts, {
      supportsForcedToolChoice: true,
      stores: false,
      temperature: facts.controls.temperature,
      reasoning: effortOnly(facts.effort),
    }),
  // Kimi fixes its sampling. Its `thinking` switch is not part of this
  // request shape, so `@none` is refused by the reasoning choice.
  moonshot: (facts) =>
    vendorRoute(facts, {
      supportsForcedToolChoice: false,
      stores: false,
      temperature: null,
      reasoning: effortOnly(facts.effort),
    }),
  // Zhipu stores for seven days; `none` turns thinking off.
  glm: (facts) =>
    vendorRoute(facts, {
      supportsForcedToolChoice: false,
      stores: true,
      temperature:
        facts.controls.temperature === null
          ? null
          : Math.min(1, facts.controls.temperature),
      reasoning: effortOnly(facts.effort),
    }),
  // DashScope stores by default; Qwen keeps its own thinking default.
  dashscope: (facts) =>
    vendorRoute(facts, {
      supportsForcedToolChoice: false,
      stores: true,
      temperature: facts.controls.temperature,
      reasoning: null,
    }),
  // MiniMax reasons only when asked, and omits the field otherwise; its
  // temperature range is (0, 1].
  minimax: (facts) => {
    const { options } = facts;
    return vendorRoute(facts, {
      supportsForcedToolChoice: false,
      stores: false,
      temperature:
        options.temperature === undefined
          ? null
          : Num.clamp(options.temperature, { minimum: 0.01, maximum: 1 }),
      reasoning: options.reasoning.thinking ? effortOnly(facts.effort) : null,
    });
  },
};

/**
 * The Responses configuration of the provider's route. `configurationFor`
 * reaches this case only for a provider `BACKEND_PROTOCOLS` maps to it.
 */
export function responsesConfiguration(
  facts: Facts,
): OpenAIResponsesConfiguration {
  // cast: a Responses backend, by the protocol lookup that chose this case.
  const provider = facts.config.provider as ResponsesProviderId;
  return RESPONSES_ROUTES[provider](facts);
}
