import { useState } from 'react';

import {
  API_KEY_PROVIDER_IDS,
  type ApiKeyProviderId,
  providerDisplayName,
} from '@texra-ai/llm';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import type { ProviderKeyRow } from '@texra/controllers/settingsView/providerKeyActions';
import { CODING_PLAN_BY_API_PROVIDER } from '@texra/shared/model/codingPlans';
import { credentialOriginLabel, PROVIDER_KEY_COPY } from '@ui/copy/credentials';

import { ApiKeyEntryForm } from './ApiKeyEntryForm';
import { ListForm } from './_shared/ListForm';
import {
  resourceStatusSummary,
  runFormWrite,
  type ResourceStatus,
} from './_shared/useAsyncListForm';
import type { Secrets } from '@texra-ai/worldline/plugins';
import type { Effect } from 'effect';
import { useChatProcess } from '../chatProcess';

/** The key rows every host lists (`providerKeyRows`), once read. */
type ProviderKeyRows = readonly ProviderKeyRow[];

function providerApiKeyStatusLabel(
  row: ProviderKeyRow | undefined,
  view: ResourceStatus<ProviderKeyRows>,
): string {
  if (row !== undefined) return credentialOriginLabel(row.status);
  if (view.loading && view.error === undefined) return 'Checking status';
  return 'Status unavailable';
}

/**
 * The list stands on the provider ids, so a key can be entered while the
 * rows are still being read or could not be: a provider then goes by its
 * own name, without the platform its region toggle picks.
 */
function buildProviderApiKeyItems(
  view: ResourceStatus<ProviderKeyRows>,
): Array<{ value: ApiKeyProviderId; label: string; description: string }> {
  return API_KEY_PROVIDER_IDS.map((provider) => {
    const row = view.data?.find((candidate) => candidate.provider === provider);
    const providerName = row?.displayName ?? providerDisplayName(provider);
    const codingPlan = CODING_PLAN_BY_API_PROVIDER.get(provider);
    return {
      value: provider,
      label:
        codingPlan && !codingPlan.exclusiveCredential
          ? `${providerName} API/${codingPlan.displayName}`
          : providerName,
      description: providerApiKeyStatusLabel(row, view),
    };
  });
}

function configuredProviderApiKeySummary(rows: ProviderKeyRows): string {
  const configured = rows
    .filter(({ status }) => status !== 'none')
    .map(({ displayName }) => displayName);
  return configured.length > 0
    ? `Configured: ${configured.join(', ')}`
    : 'No provider keys set';
}

export function formatProviderApiKeySummary(
  view: ResourceStatus<ProviderKeyRows>,
): string {
  return resourceStatusSummary(
    view,
    'Checking configured keys',
    configuredProviderApiKeySummary,
  );
}

interface ProviderApiKeyFormProps {
  readonly availableRows: number;
  /** Each provider's key status, shown beside its row; never the key. */
  readonly status: ResourceStatus<ProviderKeyRows>;
  /** The key write as a program; this form owns its one run. It yields the
   *  extra notice a provider needs, if any. */
  readonly onSave: (
    provider: ApiKeyProviderId,
    key: string,
  ) => Effect.Effect<string | void, Error, Secrets>;
  readonly onDone: (provider: ApiKeyProviderId, modelNotice?: string) => void;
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

  return (
    <ApiKeyEntryForm
      provider={provider}
      row={props.status.data?.find(
        (candidate) => candidate.provider === provider,
      )}
      error={error}
      saving={saving}
      onCancel={() => {
        setError(undefined);
        setProvider(undefined);
      }}
      onSubmit={(key) => {
        setSaving(true);
        runFormWrite(chat, () => props.onSave(provider, key), {
          onSuccess: (modelNotice) =>
            props.onDone(provider, modelNotice || undefined),
          onError: (cause) => {
            setSaving(false);
            setError(toErrorMessage(cause));
          },
        });
      }}
    />
  );
}
