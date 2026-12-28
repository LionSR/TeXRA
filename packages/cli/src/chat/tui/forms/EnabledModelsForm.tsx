// The model list of `/config`. Toggle which registry models appear in `/model`
// and the lead-model picker. Distinct from `/model`, which only chooses the
// active model among those already enabled and runnable.

import { joinFacts } from '@texra-ai/worldline/schemas';

import { setModelEnabled } from '@texra-ai/worldline/host';
import {
  enableableModelRows,
  type EnableableModelRow,
} from '@texra/controllers/settingsView/modelSelection';
import { BACK_HINT } from '@cli/tui/ui/KeyHints';
import { AsyncListForm } from './_shared/ListForm';
import { enabledLabel } from '@ui/copy/format';
import { useChatProcess } from '../chatProcess';

/** What `/config` calls the list. */
export const MODEL_LIST_LABEL = 'Model list';

interface EnabledModelsFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
  /** Told why a toggle could not be saved. */
  readonly onError: (error: unknown) => void;
}

function formatEnabledModelDescription(model: EnableableModelRow): string {
  return joinFacts([
    enabledLabel(model.enabled),
    // The harness refuses to switch off the last enabled model.
    model.locked && 'the only enabled model',
    model.providerLabel,
  ]);
}

export function EnabledModelsForm(
  props: EnabledModelsFormProps,
): React.JSX.Element {
  const { roots } = useChatProcess();
  return (
    <AsyncListForm<readonly EnableableModelRow[], EnableableModelRow>
      title={joinFacts(['/config', MODEL_LIST_LABEL])}
      loadingLabel="Loading models…"
      load={() => enableableModelRows(roots.config)}
      list={(models) => ({
        items: {
          values: models,
          display: (model) => ({
            label: model.label,
            description: formatEnabledModelDescription(model),
          }),
        },
      })}
      availableRows={props.availableRows}
      description="The models /model offers. Does not change API keys or subscriptions."
      escape={BACK_HINT}
      action="toggle"
      onSelect={(row, { update }) => {
        if (!row.locked)
          update(
            setModelEnabled({
              model: row.ref,
              enabled: !row.enabled,
              config: roots.config,
            }),
            props.onError,
          );
      }}
      onCancel={props.onClose}
    />
  );
}
