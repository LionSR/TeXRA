/**
 * TeXRA's model choices over the llm catalog: the launcher's and the
 * terminal's default models and the curated picker list, which TeXRA's settings catalog hands the
 * harness (`curatedModels`). They are not catalog facts, so they do not live
 * in `@texra-ai/llm`, and not the harness's, which curates none.
 */

/**
 * The model a new launch starts on when the launcher has stored none.
 * `CURATED_MODELS` leads with it, so it must not be a Gemini id.
 */
export const DEFAULT_AGENT_MODEL = 'openai/gpt-6.1-sol';

/**
 * The model a `texra` command starts on when nothing else names one.
 *
 * A deliberate cheap-start choice, not a recommendation: the terminal client
 * is the surface someone tries first, often with one freshly pasted provider
 * key, so the built-in default is the cheapest capable model rather than the
 * strongest. `--model`, `TEXRA_MODEL`, and the `texra.model` /
 * `texra.chat.model` / `texra.run.model` rows all outrank it, and a model this
 * machine cannot run falls back to an available one with a notice.
 */
export const CLI_CHEAP_START_MODEL = 'deepseek/deepseek-v4-pro';

/**
 * Curated models every user starts with enabled; the persisted selection is a
 * delta over this list. `llm-zoo` has no "featured" flag to derive it from, so
 * it is literal data, replaced here when an llm-zoo bump retires or
 * deprecates an entry.
 */
// `PinnedModels.vitest.ts` fails such a bump.
export const CURATED_MODELS: readonly string[] = Object.freeze([
  // The picker / new-chat default leads. Do not lead with Gemini — GPT is the
  // quality default.
  DEFAULT_AGENT_MODEL,
  'openai/gpt-6.2-sol',
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-astra',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
  'anthropic/claude-sonnet-5-5',
  'anthropic/claude-opus-5-5',
  'anthropic/claude-fable-5-2',
  'anthropic/claude-haiku-5-5',
  'google/gemini-4-neon',
  'google/gemini-4-carbon',
  'google/gemini-4-hydrogen',
  'google/gemini-3.8-flash',

  'deepseek/deepseek-flash',
  'deepseek/deepseek-v4-pro',
  'moonshot/kimi-k3.1-pro',
  'moonshot/kimi-k3.1-pro-highspeed',
  'moonshot/kimi-k3',
  'dashscope/qwen4-max',
  'dashscope/qwen4-35b-a3b',
  'minimax/MiniMax-M4',
  'minimax/MiniMax-M3',
  'minimax/MiniMax-M3.1-Flash',
  // Current non-retired GLM flagships.
  'glm/glm-5.4',
  'glm/glm-5.3',
  // Current non-retired xAI flagship — API key or experimental Grok OAuth.
  'xai/grok-4.7',
  'meta/muse-wonder-1.0',
  'meta/muse-spark-1.3',
  'meta/muse-ember-1.1',
]);
