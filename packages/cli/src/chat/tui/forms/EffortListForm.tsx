// `/effort` form: chooses the reasoning effort for the active model on its
// current route, matching the desktop/VS Code composer's reasoning picker.

import { Text } from 'ink';
import { Effect } from 'effect';

import { chatModelOptions } from '../commands/handlers/modelCommands';
import { getModelLabel, joinFacts } from '@texra-ai/worldline/schemas';
import {
  effectiveReasoningPick,
  persistentHint,
  REASONING_PICK_LABELS,
  reasoningPicks,
  type ReasoningPick,
} from '@texra/shared/model/modelPicker';
import type { SelectItem } from '@cli/tui/ui/Select';
import { CANCEL_HINT } from '@cli/tui/ui/KeyHints';

import { AsyncListForm } from './_shared/ListForm';
import { useChatProcess } from '../chatProcess';

interface LoadedEffortChoices {
  readonly modelLabel: string;
  readonly activeLevel: ReasoningPick | undefined;
  readonly items: readonly SelectItem<ReasoningPick>[];
}

interface EffortListFormProps {
  readonly currentModel: string;
  readonly availableRows: number;
  readonly selectable: boolean;
  readonly onSelect: (level: ReasoningPick) => void;
  readonly onClose: () => void;
}

export function EffortListForm(props: EffortListFormProps): React.JSX.Element {
  const { roots } = useChatProcess();
  const fallbackLabel = getModelLabel(props.currentModel || '-');
  return (
    <AsyncListForm<LoadedEffortChoices, ReasoningPick>
      title="/effort"
      loadingLabel="Loading reasoning levels…"
      load={() =>
        chatModelOptions(roots, props.currentModel).pipe(
          Effect.map(([option]): LoadedEffortChoices => {
            const modelLabel = option?.label ?? fallbackLabel;
            const efforts = option?.efforts;
            const activeLevel = effectiveReasoningPick(
              props.currentModel,
              efforts,
            );
            const items = (efforts ? reasoningPicks(efforts) : []).map(
              (level) => {
                const label = REASONING_PICK_LABELS[level];
                const description =
                  level === 'persistent'
                    ? persistentHint(
                        option && 'usageRoute' in option ? option : undefined,
                      )
                    : joinFacts([
                        level !== label.toLowerCase() && level,
                        level === efforts?.fallback && 'default',
                      ]);
                return {
                  value: level,
                  label,
                  ...(description ? { description } : {}),
                };
              },
            );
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
