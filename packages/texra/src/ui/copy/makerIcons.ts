// Local imports
import type { IconName } from '@ui/wa/iconNames';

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
});

/** The mark of the company behind a model provider, for a task's row and a
 *  plan's usage meter. A provider with no mark of its own (`others`) has none. */
export const makerIcon = (provider: string): IconName | undefined =>
  Object.hasOwn(MAKER_ICON, provider) ? MAKER_ICON[provider] : undefined;
