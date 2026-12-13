// `/models` form. Toggle which registry models appear in `/model` and the
// lead-model picker. Distinct from `/model`, which only chooses the active
// model among those already enabled and runnable.

import { Effect } from 'effect';

import { joinFacts } from '@texra-ai/worldline/schemas';

import {
  listCliEnabledModelCatalog,
  setCliModelEnabled,
} from '@cli/runtime/models/enabledModels';
import type { EnableableModelRow } from '@texra/controllers/settingsView/modelSelection';
import { AsyncListForm } from './_shared/ListForm';
import { enabledLabel } from '@ui/copy/format';
import { useChatProcess } from '../chatProcess';

interface EnabledModelsFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
}

function formatEnabledModelDescription(model: EnableableModelRow): string {
  return joinFacts([
    enabledLabel(model.enabled),
    // The harness refuses to switch off the last enabled model.
    model.locked && 'the only enabled model',
    model.providerLabel,
    model.deprecated && 'deprecated',
  ]);
}

export function EnabledModelsForm(
  props: EnabledModelsFormProps,
): React.JSX.Element {
  const { roots } = useChatProcess();
  return (
    <AsyncListForm<readonly EnableableModelRow[], string>
      title="/models"
      compactTitle={joinFacts([
        '/models',
        'Enable models that appear in pickers.',
      ])}
      loadingLabel="Loading models…"
      load={() =>
        Effect.map(listCliEnabledModelCatalog(roots), ({ rows }) => rows)
      }
      list={(models) => ({
        items: models.map((model) => ({
          value: model.ref,
          label: model.label,
          description: formatEnabledModelDescription(model),
        })),
      })}
      availableRows={props.availableRows}
      description="Enable models for /model pickers. Does not change API keys or subscriptions."
      action="toggle"
      onSelect={(id, { data: models, update }) => {
        const row = models.find((candidate) => candidate.ref === id);
        if (row && !row.locked)
          update(setCliModelEnabled(roots, id, !row.enabled));
      }}
      onCancel={props.onClose}
    />
  );
}
