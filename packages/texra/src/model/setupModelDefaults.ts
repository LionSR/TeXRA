// Third-party imports
import type { ApiKeyProviderId, ModelRef } from '@texra-ai/llm';

// Local imports - model defaults
import {
  DEFAULT_AGENT_MODEL,
  CLI_CHEAP_START_MODEL,
} from '@texra/shared/model/curatedModels';

/**
 * Provider-specific models the setup assistant can use when that provider is
 * the only known usable credential: one well-known probe model per provider,
 * so hosts do not each define their own setup routing truth. The pins are
 * literal data: `PinnedModels.vitest.ts` fails an llm-zoo bump that
 * retires or deprecates one. The openai pin must stay Codex-eligible: it
 * proves ChatGPT-subscription access. Keyed by every API-key provider, so a
 * new one does not compile until it names its probe model.
 */
export const SETUP_MODEL_BY_PROVIDER: Readonly<
  Record<ApiKeyProviderId, ModelRef>
> = Object.freeze({
  openai: DEFAULT_AGENT_MODEL,
  anthropic: 'anthropic/claude-opus-5-6',
  google: 'google/gemini-4-neon',
  xai: 'xai/grok-4.7',
  deepseek: CLI_CHEAP_START_MODEL,
  moonshot: 'moonshot/kimi-k3.1-pro',
  dashscope: 'dashscope/qwen4-max',
  minimax: 'minimax/MiniMax-M4',
  glm: 'glm/glm-5.4',
  meta: 'meta/muse-spark-1.3',
  kimiCode: 'moonshot/kimi-k3.1-pro',
});
