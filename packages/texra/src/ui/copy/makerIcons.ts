// Local imports
import type { IconName } from '@ui/wa/iconNames';

const MAKER_ICON: Readonly<Record<string, IconName>> = Object.freeze({
  anthropic: 'brand-claude',
  google: 'brand-google',
  meta: 'brand-meta',
  openai: 'brand-openai',
});

/** The mark of the company behind a model provider, for a task's row and a
 *  plan's usage meter. A provider the icon set has no mark for has none. */
export const makerIcon = (provider: string): IconName | undefined =>
  Object.hasOwn(MAKER_ICON, provider) ? MAKER_ICON[provider] : undefined;
