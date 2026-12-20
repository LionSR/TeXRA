/**
 * The settings the harness keeps over the llm provider catalog: the
 * custom-endpoint row of each provider with an HTTP endpoint of its own, and
 * the China-region toggle of each provider with two platforms. The catalog
 * (`@texra-ai/llm`) owns the provider data; these rows are the host's, read
 * into `RouteFacts` by `readEndpointFacts` and listed in the
 * settings catalog (`stateSettings.ts`). A row's title names the provider
 * as the catalog does. The endpoint rows are built from the catalog's
 * backends; the region rows cover its regional providers exactly, which
 * `modelSettings.ts` checks at compile time.
 */

// Third-party imports
import { Schema, Struct } from 'effect';
import { decodingDefault } from '@shared/schemas';
import {
  BACKEND_PROTOCOLS,
  endpointViolation,
  PROTOCOL_API_NAMES,
  providerDisplayName,
  type BackendProviderId,
} from '@texra-ai/llm';

// Local imports
import type { SettingRow } from '@shared/state/stateSettings';

/** The schema of a boolean setting: `value` when the key is absent. */
export const booleanWithDefault = (value: boolean) =>
  decodingDefault(Schema.Boolean, value);

/**
 * A custom endpoint as the base URL requests go to: the protocol written (a
 * local OpenAI-compatible server speaks plain `http:`), `https:` for a bare
 * `host/path`, and no trailing slash.
 */
export const customEndpoint = (input: string): string =>
  (input.includes('://') ? input : `https://${input}`).replace(/\/+$/, '');

/** What a stored endpoint the check now rejects reads as: an `.invalid`
 *  host, which never resolves (RFC 2606), named for the setting to fix. */
const REJECTED_ENDPOINT = 'https://stored-endpoint-setting-rejected.invalid';

/** An endpoint row's value: empty for the default endpoint, else a URL the
 *  run history accepts as an origin's endpoint (`endpointViolation`), so a
 *  value carrying userinfo, a query string or a fragment is refused when it
 *  is written instead of rewritten when it is read. */
const EndpointSettingSchema = Schema.String.check(
  Schema.makeFilter(
    (url) => url === '' || (endpointViolation(customEndpoint(url)) ?? true),
  ),
);

/**
 * A provider's custom-endpoint row, stored as
 * `<namespace>.endpoint.<id>.<protocol>`. The value is a base URL for the
 * protocol the provider's requests use, so the key names that protocol: when
 * a provider moves to another protocol its row takes a new key, starting
 * empty, and the URL saved for the old protocol stays stored and unread
 * instead of receiving requests it does not serve.
 */
const endpointRow = <const Id extends BackendProviderId>(id: Id) =>
  ({
    id,
    key: `endpoint.${id}.${BACKEND_PROTOCOLS[id]}` as const,
    schema: decodingDefault(EndpointSettingSchema, ''),
    // A stored value that no longer passes must not fall back to the
    // provider's own endpoint, which would send requests past the gateway
    // the person chose; it reads as a host that cannot resolve, so the call
    // fails instead of going elsewhere.
    invalidValue: REJECTED_ENDPOINT,
    title: `${providerDisplayName(id)} endpoint`,
    description: `Custom base URL for ${providerDisplayName(id)} requests, which use the ${PROTOCOL_API_NAMES[BACKEND_PROTOCOLS[id]]}. Leave empty to use the default endpoint.`,
    slot: 'globalState',
  }) as const satisfies SettingRow<string> & { readonly id: Id };

/** The custom-endpoint row of every backend provider, in catalog order. */
export const PROVIDER_ENDPOINT_SETTINGS = Object.freeze(
  // cast: each row is built from its own id, so its key names that id's
  // protocol, not any backend's.
  Struct.keys(BACKEND_PROTOCOLS).map(endpointRow) as {
    readonly [Id in BackendProviderId]: ReturnType<typeof endpointRow<Id>>;
  }[BackendProviderId][],
);

/** A China-region toggle: "set" is the China region. */
type RegionSettingRow = SettingRow<boolean> & { readonly provider: string };

// China is the default since moonshot.cn is the primary platform; when
// toggled off (international), keys come from platform.moonshot.ai. Keys
// are platform-specific — a .cn key does not work on .ai.
export const MOONSHOT_REGION_SETTING = {
  provider: 'moonshot',
  key: 'moonshot.useChina',
  schema: booleanWithDefault(true),
  title: 'Kimi/Moonshot China region',
  description:
    'Use the China endpoint instead of the international one. Enabled by default. Keys are platform-specific: a key from one region does not work on the other.',
  slot: 'globalState',
} as const satisfies RegionSettingRow;

export const DASHSCOPE_REGION_SETTING = {
  provider: 'dashscope',
  key: 'dashscope.useChina',
  schema: booleanWithDefault(false),
  title: 'Qwen China region (Bailian)',
  description:
    'Use the China region endpoint instead of the international one. Display name switches to "Bailian".',
  slot: 'globalState',
} as const satisfies RegionSettingRow;

export const MINIMAX_REGION_SETTING = {
  provider: 'minimax',
  key: 'minimax.useChina',
  schema: booleanWithDefault(false),
  title: 'MiniMax China region',
  description:
    'Use the China region endpoint instead of the international one. API keys are region-specific — you must obtain a key from the matching region.',
  slot: 'globalState',
} as const satisfies RegionSettingRow;

// China is the default since bigmodel.cn is the primary platform; when
// toggled off (international), the key URL is z.ai.
export const GLM_REGION_SETTING = {
  provider: 'glm',
  key: 'glm.useChina',
  schema: booleanWithDefault(true),
  title: 'GLM China region',
  description:
    'Use the China region endpoint instead of the international one. Enabled by default. API keys work with either endpoint.',
  slot: 'globalState',
} as const satisfies RegionSettingRow;

/** The China-region toggles, in catalog order. */
export const PROVIDER_REGION_SETTINGS = Object.freeze([
  MOONSHOT_REGION_SETTING,
  DASHSCOPE_REGION_SETTING,
  MINIMAX_REGION_SETTING,
  GLM_REGION_SETTING,
] as const);

/** A provider's custom-endpoint row, if it offers one. */
export function providerEndpointSetting(
  provider: string,
): (typeof PROVIDER_ENDPOINT_SETTINGS)[number] | undefined {
  return PROVIDER_ENDPOINT_SETTINGS.find((row) => row.id === provider);
}

/** The region toggle of a provider, if the provider has two platforms. */
export function providerRegionSetting(
  provider: string,
): (typeof PROVIDER_REGION_SETTINGS)[number] | undefined {
  return PROVIDER_REGION_SETTINGS.find((row) => row.provider === provider);
}
