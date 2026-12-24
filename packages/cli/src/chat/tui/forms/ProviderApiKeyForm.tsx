import { Text } from 'ink';
import { useState } from 'react';

import {
  API_KEY_PROVIDER_IDS,
  apiKeyEnvName,
  type CredentialOrigin,
  type ApiKeyProviderId,
  providerDisplayName,
} from '@texra-ai/llm';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { providerKeyUrl } from '@texra/model/providerPresentation';
import { CODING_PLAN_BY_API_PROVIDER } from '@texra/shared/model/codingPlans';
import { credentialOriginLabel, PROVIDER_KEY_COPY } from '@ui/copy/credentials';
import { planCreditsHint } from '@ui/copy/modelAccess';

import { ListForm } from './_shared/ListForm';
import { TextEntryForm } from './_shared/TextEntryForm';
import {
  resourceStatusSummary,
  runFormWrite,
  type ResourceStatus,
} from './_shared/useAsyncListForm';
import type { Secrets } from '@texra-ai/worldline/plugins';
import type { Effect } from 'effect';
import { useChatProcess } from '../chatProcess';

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
  /** The key write as a program; this form owns its one run. */
  readonly onSave: (
    provider: ApiKeyProviderId,
    key: string,
  ) => Effect.Effect<void, Error, Secrets>;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}

/** Keep provider selection and masked key entry inside the CLI process. */
export function ProviderApiKeyForm(
  props: ProviderApiKeyFormProps,
): React.JSX.Element {
  const { chat } = useChatProcess();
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
  const planCredits = planCreditsHint(provider);
  return (
    <TextEntryForm
      title={PROVIDER_KEY_COPY.add}
      helper={
        <>
          <Text dimColor>
            Provider: {choice?.displayName ?? providerDisplayName(provider)}
          </Text>
          {choice?.keyUrl ? (
            <Text dimColor>Get a key: {choice.keyUrl}</Text>
          ) : null}
          {planCredits ? (
            <Text dimColor>
              {planCredits.hint} {planCredits.docUrl}
            </Text>
          ) : null}
        </>
      }
      placeholder="Enter your API key (hidden)"
      hint={
        <>
          Stored in TeXRA secrets on Enter — or set {apiKeyEnvName(provider)} in
          your environment.
        </>
      }
      error={error}
      saving={saving}
      onCancel={() => {
        setError(undefined);
        setProvider(undefined);
      }}
      onSubmit={(key) => {
        setSaving(true);
        runFormWrite(chat, () => props.onSave(provider, key), {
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
