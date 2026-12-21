/**
 * The page that issues a model provider's API keys: for a provider with a
 * China and an international platform, the page of the platform the region
 * toggle picks. Keys are platform-specific (a moonshot.cn key does not work on
 * moonshot.ai), so the key page follows the same toggle the endpoint does.
 */
import {
  Settings,
  type SettingsStores,
  type StateReadFailed,
} from '@texra-ai/worldline/plugins';
import { Effect } from 'effect';

import type { ApiKeyProviderId } from '@texra-ai/llm';
import { providerRegionSetting } from '@texra-ai/worldline/schemas';
import { KEY_PAGES, type Regional } from '@texra/shared/model/keyPages';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';

/** Whether `provider`'s region toggle picks its China platform. */
function useChinaRegion(
  stores: SettingsStores,
  provider: string,
): Effect.Effect<boolean, StateReadFailed> {
  const toggle = providerRegionSetting(provider);
  return toggle ? Settings.get(stores, toggle) : Effect.succeed(false);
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
  stores: SettingsStores,
  provider: ApiKeyProviderId,
): Effect.Effect<string, StateReadFailed> {
  return Effect.map(useChinaRegion(stores, provider), (chinaRegion) =>
    keyPageOn(provider, chinaRegion),
  );
}
