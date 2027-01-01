/**
 * The direct API-key providers and the lookup of their keys over the
 * caller's {@link CredentialStore}: the stored key, then the provider's
 * conventional environment variable.
 */
import { Effect, Redacted, Schema } from 'effect';

import {
  type CredentialOrigin,
  type CredentialStore,
  envVar,
  type SecretsFailed,
} from './credentials.js';
import {
  API_KEY_PROVIDER_IDS,
  findModelProviderPlugin,
  type ApiKeyProviderId,
} from './providerPlugins.js';

/** Runtime-checked narrowing for provider strings. */
export const isApiProvider = Schema.is(Schema.Literals(API_KEY_PROVIDER_IDS));

/** Secret storage key for a provider's API key. */
export function apiKeySecretName(provider: ApiKeyProviderId): string {
  return `apiKey.${provider}`;
}

/** Environment variable for a provider's API key. */
export function apiKeyEnvName(provider: ApiKeyProviderId): string {
  const plugin = findModelProviderPlugin(provider);
  return plugin?.kind === 'plan-key'
    ? plugin.apiKeyEnvName
    : `${provider.toUpperCase()}_API_KEY`;
}

/**
 * Every environment variable read as a provider API key, derived from the
 * provider manifest, so a provider added there is covered here: what a host
 * keeps out of a child process's environment, for one.
 */
export const API_KEY_ENV_NAMES: readonly string[] = Object.freeze(
  API_KEY_PROVIDER_IDS.map(apiKeyEnvName),
);

/**
 * What a secret-store entry is, the inverse of {@link apiKeySecretName}: the
 * provider whose API key it holds, `'unknown'` for an API-key entry of no
 * provider this build knows, or `undefined` for every other entry (an
 * OAuth session, a secret of the caller's own).
 */
export function apiKeyEntry(
  key: string,
): ApiKeyProviderId | 'unknown' | undefined {
  if (!key.startsWith('apiKey.')) return undefined;
  const provider = key.slice('apiKey.'.length);
  return isApiProvider(provider) ? provider : 'unknown';
}

/**
 * The provider whose API key a secret-store entry holds, when a write to it
 * can change which models route: `undefined` for an entry that is no API key
 * and for the key of a provider this build does not know, which routes no
 * model.
 */
export function routedApiKeyProvider(
  key: string,
): ApiKeyProviderId | undefined {
  const provider = apiKeyEntry(key);
  return provider === 'unknown' ? undefined : provider;
}

/** A provider's key, sealed, and its origin. */
export interface ResolvedApiKey {
  /**
   * Held as `Redacted` from the store outward, so every caller carries a value
   * that renders as `<redacted:provider>` if it ever reaches a log, a trace,
   * or `JSON.stringify`. Only the call that hands the credential to a
   * provider client unwraps it.
   */
  value: Redacted.Redacted<string> | undefined;
  origin: CredentialOrigin;
}

/**
 * Unwrap a sealed key at the one point it is handed to a foreign runtime: a
 * provider SDK, a subprocess environment, a usage client. Every other caller
 * keeps the `Redacted` value, which renders as `<redacted:provider>` in a log,
 * a trace, or `JSON.stringify`. Named rather than inlined so the places that
 * expose a credential are greppable, and so a caller need not import `effect`
 * to hand a key onward.
 */
export function exposeApiKey(key: Redacted.Redacted<string>): string {
  return Redacted.value(key);
}

/**
 * The provider's key and where it came from: the secret store (the
 * authority; no copy of it is cached here), then the provider's conventional
 * variable in Effect's ambient `ConfigProvider`, which the host installs.
 * Both are trimmed and a blank value reads as unset, so an empty variable
 * does not mask anything. A program: a caller yields it and matches
 * {@link SecretsFailed} instead of catching `unknown` from a rejected read.
 */
export const apiKey = Effect.fnUntraced(function* (
  credentials: CredentialStore,
  provider: ApiKeyProviderId,
): Effect.fn.Return<ResolvedApiKey, SecretsFailed> {
  const sealed = (value: string) => Redacted.make(value, { label: provider });
  const stored = (yield* credentials.get(apiKeySecretName(provider)))?.trim();
  if (stored) return { value: sealed(stored), origin: 'secret' };
  const set = (yield* envVar(apiKeyEnvName(provider)))?.trim();
  return set
    ? { value: sealed(set), origin: 'env' }
    : { value: undefined, origin: 'none' };
});

/** Where every API-key provider's key comes from. */
export function apiKeyOrigins(
  credentials: CredentialStore,
): Effect.Effect<Record<ApiKeyProviderId, CredentialOrigin>, SecretsFailed> {
  return Effect.forEach(
    API_KEY_PROVIDER_IDS,
    (provider) =>
      Effect.map(
        apiKey(credentials, provider),
        ({ origin }) => [provider, origin] as const,
      ),
    { concurrency: 'unbounded' },
  ).pipe(
    Effect.map(
      // `entries` holds one pair per id in API_KEY_PROVIDER_IDS, which lists
      // every ApiKeyProviderId, so the record is total.
      (entries) =>
        // cast: total over ApiKeyProviderId, per the note above.
        Object.fromEntries(entries) as Record<
          ApiKeyProviderId,
          CredentialOrigin
        >,
    ),
  );
}

/**
 * Check whether a usable API key is resolved for a provider (secret storage,
 * then environment, both trimmed and blank-filtered by {@link apiKey}).
 * This is the existence check every host shares.
 */
export function hasUsableApiKey(
  credentials: CredentialStore,
  provider: ApiKeyProviderId,
): Effect.Effect<boolean, SecretsFailed> {
  return Effect.map(
    apiKey(credentials, provider),
    (resolved) => resolved.value !== undefined,
  );
}
