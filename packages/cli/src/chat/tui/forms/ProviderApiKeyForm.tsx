import { useState } from 'react';

import {
  API_KEY_PROVIDER_IDS,
  type CredentialOrigin,
  type ApiKeyProviderId,
  providerDisplayName,
} from '@texra-ai/llm';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { providerKeyUrl } from '@texra/model/providerPresentation';
import { CODING_PLAN_BY_API_PROVIDER } from '@texra/shared/model/codingPlans';
import { credentialOriginLabel, PROVIDER_KEY_COPY } from '@ui/copy/credentials';

import { ApiKeyEntryForm } from './ApiKeyEntryForm';
import { ListForm } from './_shared/ListForm';
import {
  resourceStatusSummary,
  runFormWrite,
  type ResourceStatus,
} from './_shared/useAsyncListForm';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { commitProviderKey } from '@texra/controllers/settingsView/providerKeyActions';
import { planFallbackName } from '@ui/copy/modelAccess';
import { Effect } from 'effect';
import { useChatProcess } from '../chatProcess';
import { tuiUi } from '../hosts/tuiUiHost';

/** A provider in the key list as `providerKeyRows` reads it: its name and
 *  key page on the platform its region toggle picks, and where its key comes
 *  from (absent before the status is read). */
interface ProviderKeyChoice {
  readonly provider: ApiKeyProviderId;
  readonly displayName: string;
  readonly keyUrl: string | undefined;
  readonly status?: CredentialOrigin;
}

type ProviderKeyChoices = ResourceStatus<readonly ProviderKeyChoice[]>;

/** The loaded rows, or every provider under its catalog name and default
 *  key page while the read is in flight or has failed. */
const choicesOf = (view: ProviderKeyChoices): readonly ProviderKeyChoice[] =>
  view.data ??
  API_KEY_PROVIDER_IDS.map((provider) => ({
    provider,
    displayName: providerDisplayName(provider),
    keyUrl: providerKeyUrl(provider),
  }));

function providerApiKeyStatusLabel(
  status: CredentialOrigin | undefined,
  view: ProviderKeyChoices,
): string {
  if (status !== undefined) return credentialOriginLabel(status);
  if (view.loading && view.error === undefined) return 'Checking status';
  return 'Status unavailable';
}

function providerApiKeyFormLabel({
  provider,
  displayName,
}: ProviderKeyChoice): string {
  const codingPlan = CODING_PLAN_BY_API_PROVIDER.get(provider);
  return codingPlan && !codingPlan.exclusiveCredential
    ? `${displayName} API/${codingPlan.displayName}`
    : displayName;
}

function buildProviderApiKeyItems(
  view: ProviderKeyChoices,
): Array<{ value: ApiKeyProviderId; label: string; description: string }> {
  return choicesOf(view).map((choice) => ({
    value: choice.provider,
    label: providerApiKeyFormLabel(choice),
    description: providerApiKeyStatusLabel(choice.status, view),
  }));
}

function configuredProviderApiKeySummary(
  choices: readonly ProviderKeyChoice[],
): string {
  const configured = choices
    .filter(({ status }) => status === 'secret' || status === 'env')
    .map(({ displayName }) => displayName);
  return configured.length > 0
    ? `Configured: ${configured.join(', ')}`
    : 'No provider keys set';
}

export function formatProviderApiKeySummary(view: ProviderKeyChoices): string {
  return resourceStatusSummary(
    view,
    'Checking configured keys',
    configuredProviderApiKeySummary,
  );
}

interface ProviderApiKeyFormProps {
  readonly availableRows: number;
  /** Each provider's key status, shown beside its row; never the key. */
  readonly status: ProviderKeyChoices;
  /** The key is stored and its notices are in the transcript. */
  readonly onDone: () => void;
  readonly onCancel: () => void;
}

/**
 * Store a provider key through the shared key action, then say what a coding
 * plan's key changes. That action owns the write and the "<provider> API key
 * has been set" notice on every host; the tip names the terminal's own
 * commands, so it is worded here, once for `/key` and `/config`.
 */
const saveProviderKey = Effect.fn('ProviderApiKeyForm.saveProviderKey')(
  function* (stores: SettingsStores, provider: ApiKeyProviderId, key: string) {
    yield* commitProviderKey(tuiUi, stores, provider, key);
    const codingPlan = CODING_PLAN_BY_API_PROVIDER.get(provider);
    if (!codingPlan) return;
    const { title, description } = codingPlan.preference;
    // The switch is named as `/config` and `/login` show it; what it routes
    // is its setting row's description, so no model is named here by hand.
    const opener = codingPlan.exclusiveCredential
      ? `the ${codingPlan.displayName} models use your subscription automatically`
      : `${planFallbackName(codingPlan.usageRoute)} is the default`;
    yield* tuiUi.notify(
      'info',
      `Tip: ${opener}. '${title}' in \`/login\` or \`/config\`: ${description}`,
    );
  },
);

/** Keep provider selection and masked key entry inside the CLI process. */
export function ProviderApiKeyForm(
  props: ProviderApiKeyFormProps,
): React.JSX.Element {
  const { chat, roots } = useChatProcess();
  const [provider, setProvider] = useState<ApiKeyProviderId>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  if (provider === undefined) {
    return (
      <ListForm
        title={PROVIDER_KEY_COPY.add}
        availableRows={props.availableRows}
        items={buildProviderApiKeyItems(props.status)}
        description="Choose the service that issued the key."
        action="select"
        onSelect={(candidate) => {
          setError(undefined);
          setProvider(candidate);
        }}
        onCancel={props.onCancel}
      />
    );
  }

  // The provider was picked from these rows, so its row is among them.
  const choice = choicesOf(props.status).find(
    (row) => row.provider === provider,
  );
  return (
    <ApiKeyEntryForm
      provider={provider}
      displayName={choice?.displayName ?? providerDisplayName(provider)}
      keyUrl={choice?.keyUrl}
      error={error}
      saving={saving}
      onCancel={() => {
        setError(undefined);
        setProvider(undefined);
      }}
      onSubmit={(key) => {
        setSaving(true);
        runFormWrite(chat, () => saveProviderKey(roots, provider, key), {
          onSuccess: props.onDone,
          onError: (cause) => {
            setSaving(false);
            setError(toErrorMessage(cause));
          },
        });
      }}
    />
  );
}
