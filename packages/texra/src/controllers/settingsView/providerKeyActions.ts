/**
 * Shared provider-key policy: every surface that sets or removes a provider's
 * API key goes through these, so the secret name, the confirmation and the
 * notice cannot drift between hosts, and the settings view's profile page
 * reads each key's status here. A host passes its own `dialogs` and
 * presents a failure at its own entry.
 */
import { Effect, Schema } from 'effect';

import {
  API_KEY_PROVIDER_IDS,
  apiKeyOrigins,
  apiKeySecretName,
  isApiProvider,
  providerDisplayName,
} from '@texra-ai/llm';
import { Secrets, type ConfigProvider } from '@texra-ai/worldline/plugins';
import type { Dialogs, HostFailed, Notices } from '@texra/hosts/uiHosts';
import { getProviderKeyUrl } from '@texra/model/providerPresentation';
import { CODING_PLAN_BY_API_PROVIDER } from '@texra/shared/model/codingPlans';
import { PROVIDER_KEY_COPY } from '@ui/copy/credentials';
import { planFallbackName } from '@ui/copy/modelAccess';

/**
 * Every provider that takes a key, with the key page of the platform its
 * region toggle picks, with where its key comes
 * from: one batched read of the process `Secrets`. The rows every host's key
 * list shows.
 */
export const providerKeyRows = Effect.fn('providerKeyRows')(function* (
  config: ConfigProvider,
) {
  const origins = yield* apiKeyOrigins(yield* Secrets);
  return API_KEY_PROVIDER_IDS.map((provider) => ({
    provider,
    displayName: providerDisplayName(provider),
    keyUrl: getProviderKeyUrl(config, provider),
    status: origins[provider],
  }));
});

/**
 * A key write or removal that failed. A committed change repaints nothing
 * here: every host's secret store publishes `credentialChanged`, and each
 * credential surface follows that signal.
 */
export class ProviderKeyActionFailed extends Schema.TaggedError<ProviderKeyActionFailed>()(
  'ProviderKeyActionFailed',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

type KeyAction = Effect.Effect<void, ProviderKeyActionFailed, Secrets>;

/** Ask for `provider`'s key and store it; a dismissed prompt stores nothing. */
export const setProviderKey = (dialogs: Dialogs, provider: string): KeyAction =>
  named(provider, 'set', (displayName) =>
    Effect.gen(function* () {
      const apiKey = yield* dialogs.input({
        prompt: PROVIDER_KEY_COPY.enter(displayName),
        secret: true,
        placeholder: PROVIDER_KEY_COPY.placeholder,
      });
      if (apiKey == null) return;
      yield* storeProviderKey(
        dialogs,
        displayName,
        provider,
        apiKey,
        undefined,
      );
    }),
  );

/** Store a key the calling surface already holds; `where` is the host's
 *  place for a coding plan's switch, for a host that is not already showing
 *  it. */
export const commitProviderKey = (
  notices: Notices,
  provider: string,
  apiKey: string,
  where?: string,
): KeyAction =>
  named(provider, 'set', (displayName) =>
    storeProviderKey(notices, displayName, provider, apiKey, where),
  );

/** Remove `provider`'s key once the user confirms. */
export const removeProviderKey = (
  dialogs: Dialogs,
  provider: string,
): KeyAction =>
  named(provider, 'remove', (displayName) =>
    Effect.gen(function* () {
      const confirmed = yield* dialogs.confirm({
        message: `Remove the ${displayName} API key? This cannot be undone.`,
        action: 'Remove',
      });
      if (!confirmed) return;

      yield* (yield* Secrets).delete(yield* secretNameFor(provider));
      // The removal already happened; a toast that cannot be shown is logged
      // by the host, never a failed change.
      yield* dialogs.notify('info', `${displayName} API key has been removed`);
    }),
  );

const PROVIDER_PLACEHOLDER_PATTERNS: readonly RegExp[] = [
  /^(sk-?)?(x{3,}|\*{3,}|\.{3,}|<.*>|your[- _]?(?:api[- _]?)?key)/i,
  /^(?:api[- _]?)?key[- _]?here$/i,
  /^placeholder$/i,
  /^example$/i,
];

/** Reject common masked/example values before they enter the secret store. */
function looksLikeCredentialPlaceholder(value: string): boolean {
  if (value.length < 8) return true;
  return PROVIDER_PLACEHOLDER_PATTERNS.some((pattern) => pattern.test(value));
}

/** A value refused before it reaches the secret store: empty, or a masked
 *  or example value. The message is the sentence the user reads. */
class CredentialRejected extends Schema.TaggedError<CredentialRejected>()(
  'CredentialRejected',
  { message: Schema.String },
) {}

/**
 * What a saved key changes for a coding plan's provider: how its models are
 * routed now, and the switch that changes that. The switch is named by its
 * setting row, and what it routes is the row's description, so no model is
 * named here by hand.
 */
function codingPlanKeyTip(
  provider: string,
  where: string | undefined,
): string | undefined {
  const codingPlan = CODING_PLAN_BY_API_PROVIDER.get(provider);
  if (!codingPlan) return undefined;
  const { title, description } = codingPlan.preference;
  const opener = codingPlan.exclusiveCredential
    ? `the ${codingPlan.displayName} models use your subscription automatically`
    : `${planFallbackName(codingPlan.usageRoute)} is the default`;
  return `Tip: ${opener}. '${title}'${where === undefined ? '' : ` in ${where}`}: ${description}`;
}

/** Validate, trim and store a provider's key, the same way for every host,
 *  and say what the key changes for a coding plan. */
const storeProviderKey = Effect.fn('providerKeyActions.storeProviderKey')(
  function* (
    notices: Notices,
    displayName: string,
    provider: string,
    apiKey: string,
    where: string | undefined,
  ) {
    const subject = `${displayName} API key`;
    const normalized = apiKey.trim();
    if (!normalized)
      return yield* new CredentialRejected({ message: `${subject} is empty.` });
    if (looksLikeCredentialPlaceholder(normalized))
      return yield* new CredentialRejected({
        message: `This looks like a placeholder rather than a ${subject}. Enter the key issued by the provider.`,
      });
    yield* (yield* Secrets).set(yield* secretNameFor(provider), normalized);
    yield* notices.notify('info', `${displayName} API key has been set`);
    const tip = codingPlanKeyTip(provider, where);
    if (tip !== undefined) yield* notices.notify('info', tip);
  },
);

/** Run `action` with the provider's display name, and name a failure of it
 *  after the provider; interruption propagates. */
const named = Effect.fn('providerKeyActions.named')(function* (
  provider: string,
  verb: 'set' | 'remove',
  action: (
    displayName: string,
  ) => Effect.Effect<void, Error | HostFailed, Secrets>,
): Effect.fn.Return<void, ProviderKeyActionFailed, Secrets> {
  const label = providerDisplayName(provider);
  yield* action(label).pipe(
    Effect.mapError(
      (cause) =>
        new ProviderKeyActionFailed({
          message: `Could not ${verb} ${label} API key`,
          cause,
        }),
    ),
  );
});

/**
 * The credential store's name for a provider's key. An unknown provider is a
 * failure of the action, reported like any other, never a thrown defect.
 */
function secretNameFor(
  provider: string,
): Effect.Effect<string, ProviderKeyActionFailed> {
  return isApiProvider(provider)
    ? Effect.succeed(apiKeySecretName(provider))
    : Effect.fail(
        new ProviderKeyActionFailed({
          message: `Unknown API provider: ${provider}`,
          cause: undefined,
        }),
      );
}
