// Local imports
import type { ApiKeyProviderId, ModelProvider } from '@texra-ai/llm';
import type { SubscriptionAuthProvider } from '@texra-ai/worldline/schemas';
import type { HistorySource } from '@texra/shared/session/hostSnapshot';
import type { IconName } from '@ui/wa/iconNames';

/** A provider by its id, whichever catalog names it, or a coding agent. */
type Maker =
  | `${ModelProvider}`
  | ApiKeyProviderId
  | SubscriptionAuthProvider
  | HistorySource
  | 'codex-cloud';

const MAKER_ICON: Readonly<Record<string, IconName>> = Object.freeze({
  anthropic: 'brand-claude',
  antigravity: 'brand-gemini',
  'claude-code': 'brand-claude',
  codex: 'brand-openai',
  'codex-cloud': 'brand-openai',
  chatgpt: 'brand-openai',
  copilot: 'brand-copilot',
  dashscope: 'brand-qwen',
  deepseek: 'brand-deepseek',
  glm: 'brand-zhipu',
  google: 'brand-gemini',
  grok: 'brand-xai',
  'kimi-code': 'brand-moonshot',
  // Kimi Code is Moonshot's plan.
  kimiCode: 'brand-moonshot',
  meta: 'brand-meta',
  minimax: 'brand-minimax',
  moonshot: 'brand-moonshot',
  openai: 'brand-openai',
  opencode: 'brand-opencode',
  orca: 'brand-orca',
  xai: 'brand-xai',
} satisfies Partial<Record<Maker, IconName>>);

/** The mark of the company behind a provider or a coding agent, by its id.
 *  A provider with no mark of its own (`others`) has none. */
export const makerIcon = (provider: string): IconName | undefined =>
  Object.hasOwn(MAKER_ICON, provider) ? MAKER_ICON[provider] : undefined;

/** The mark of a model's maker: a reference names its provider before its
 *  slash, a registered model's and an external agent's own alike. */
export const modelMakerIcon = (model: string): IconName | undefined =>
  makerIcon(model.replace(/\/.*/s, ''));
