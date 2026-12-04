// `/effort` form: chooses the reasoning effort for the active model on its
// current route, matching the desktop/VS Code composer's reasoning picker.

import { Text } from 'ink';
import { Effect } from 'effect';

import { selectModel, type ReasoningEffort } from '@texra-ai/llm';
import { loadModelOptions } from '@texra/model/setupCredentialAccess';
import { getModelLabel, joinFacts } from '@texra-ai/worldline/schemas';
import {
  effectiveReasoningLevel,
  REASONING_LEVEL_LABELS,
} from '@texra/shared/model/modelPicker';
import type { SelectItem } from '@cli/tui/ui/Select';
import { CANCEL_HINT } from '@cli/tui/ui/KeyHints';

import { AsyncListForm } from './_shared/ListForm';
import { useChatProcess } from '../chatProcess';

interface LoadedEffortChoices {
  readonly modelLabel: string;
  readonly activeLevel: ReasoningEffort | undefined;
  readonly items: readonly SelectItem<ReasoningEffort>[];
}

interface EffortListFormProps {
  readonly currentModel: string;
  readonly availableRows: number;
  readonly selectable: boolean;
  readonly onSelect: (level: ReasoningEffort) => void;
  readonly onClose: () => void;
}

export function EffortListForm(props: EffortListFormProps): React.JSX.Element {
  const { roots } = useChatProcess();
  const fallbackLabel = getModelLabel(props.currentModel || '-');
  // Ask for the route's defaults without the current effort override. The
  // mode still belongs to the route, since it can change which one serves it.
  const selected = selectModel(props.currentModel);
  const routeModel = selected
    ? selected.config.ref +
      (selected.request.mode ? `+${selected.request.mode}` : '')
    : props.currentModel;
  return (
    <AsyncListForm<LoadedEffortChoices, ReasoningEffort>
      title="/effort"
      loadingLabel="Loading reasoning levels…"
      load={() =>
        loadModelOptions(roots, [routeModel]).pipe(
          Effect.map(([option]): LoadedEffortChoices => {
            const modelLabel = option?.label ?? fallbackLabel;
            const efforts = option?.efforts;
            const activeLevel = effectiveReasoningLevel(
              props.currentModel,
              efforts,
            );
            const items: SelectItem<ReasoningEffort>[] = (
              efforts?.levels ?? []
            ).map((level) => {
              const label = REASONING_LEVEL_LABELS[level];
              const description = joinFacts([
                level !== label.toLowerCase() && level,
                level === efforts?.fallback && 'default',
              ]);
              return {
                value: level,
                label,
                ...(description ? { description } : {}),
              };
            });
            return { modelLabel, activeLevel, items };
          }),
        )
      }
      list={(data) => ({
        items: data.items,
        activeValue: data.activeLevel,
        description: props.selectable
          ? `Choose the reasoning effort for ${data.modelLabel}.`
          : `Reasoning effort for ${data.modelLabel}. Finish the active response before changing it.`,
        compactDetail: (
          <Text dimColor wrap="truncate-end">
            {data.modelLabel}
          </Text>
        ),
        emptyMessage: `${data.modelLabel} does not offer selectable reasoning effort levels.`,
      })}
      availableRows={props.availableRows}
      compactVisibleItems={props.availableRows - 5}
      selectMarginTop={1}
      emptyClosesOnEnter
      action={props.selectable ? 'select' : 'close'}
      escape={CANCEL_HINT}
      onSelect={(level) => {
        if (!props.selectable) {
          props.onClose();
          return;
        }
        props.onSelect(level);
      }}
      onCancel={props.onClose}
    />
  );
}
