// Local imports
import type { ApiKeyProviderId, ModelProvider } from '@texra-ai/llm';
import type { IconName } from '@ui/wa/iconNames';

/** A provider by its id, whichever catalog names it. */
type Provider = `${ModelProvider}` | ApiKeyProviderId;

const MAKER_ICON: Partial<Record<Provider, IconName>> = Object.freeze({
  anthropic: 'brand-claude',
  copilot: 'brand-copilot',
  dashscope: 'brand-qwen',
  deepseek: 'brand-deepseek',
  glm: 'brand-zhipu',
  google: 'brand-gemini',
  // Kimi Code is Moonshot's plan.
  kimiCode: 'brand-moonshot',
  meta: 'brand-meta',
  minimax: 'brand-minimax',
  moonshot: 'brand-moonshot',
  openai: 'brand-openai',
  xai: 'brand-xai',
});

/** The mark of the company behind a model provider, for a task's row and a
 *  plan's usage meter. A provider with no mark of its own (`others`) has none. */
export const makerIcon = (provider: Provider): IconName | undefined =>
  MAKER_ICON[provider];
