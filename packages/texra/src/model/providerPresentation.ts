/**
 * The page that issues a model provider's API keys: for a provider with a
 * China and an international platform, the page of the platform the region
 * toggle picks. Keys are platform-specific (a moonshot.cn key does not work on
 * moonshot.ai), so the key page follows the same toggle the endpoint does.
 */
import { type ConfigProvider, Settings } from '@texra-ai/worldline/plugins';

import type { ApiKeyProviderId } from '@texra-ai/llm';
import { providerRegionSetting } from '@texra-ai/worldline/schemas';
import { KEY_PAGES, type Regional } from '@texra/shared/model/keyPages';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';

/** Whether `provider`'s region toggle picks its China platform. */
function useChinaRegion(config: ConfigProvider, provider: string): boolean {
  const toggle = providerRegionSetting(provider);
  return toggle ? Settings.get(config, toggle) : false;
}

/** Whether `provider`'s region toggle picks its China platform while unset. */
function regionByDefault(provider: string): boolean {
  const toggle = providerRegionSetting(provider);
  return toggle ? Settings.defaultOf(TEXRA_SETTINGS.catalog, toggle) : false;
}

/** The page that issues `provider`'s API keys on the platform `chinaRegion`
 *  names; a provider with one platform has one page. */
function keyPageOn(provider: ApiKeyProviderId, chinaRegion: boolean): string {
  const page: string | Regional = KEY_PAGES[provider];
  if (typeof page === 'string') return page;
  return chinaRegion ? page.china : page.international;
}

/**
 * The page that issues a key provider's API keys, on its region toggle's
 * default platform: for a caller that holds no setting.
 */
export function providerKeyUrl(provider: ApiKeyProviderId): string {
  return keyPageOn(provider, regionByDefault(provider));
}

/**
 * The page that issues a key provider's API keys, on the platform its region
 * toggle picks. Every key provider has one.
 */
export function getProviderKeyUrl(
  config: ConfigProvider,
  provider: ApiKeyProviderId,
): string {
  return keyPageOn(provider, useChinaRegion(config, provider));
}
