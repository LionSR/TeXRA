// Local imports
import type { ApiKeyProviderId, ModelProvider } from '@texra-ai/llm';
import type { IconName } from '@ui/wa/iconNames';

/** A provider by its id, whichever catalog names it. */
type Provider = `${ModelProvider}` | ApiKeyProviderId;

const MAKER_ICON: Readonly<Record<string, IconName>> = Object.freeze({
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
} satisfies Partial<Record<Provider, IconName>>);

/** The mark of the company behind a model, for a task's row, a model
 *  choice and a plan's usage meter: by the provider of a registered model,
 *  else by the provider
 *  a reference names before its slash (an external agent's own model id).
 *  A provider with no mark of its own (`others`) has none. */
export const makerIcon = (provider: string): IconName | undefined =>
  Object.hasOwn(MAKER_ICON, provider) ? MAKER_ICON[provider] : undefined;
