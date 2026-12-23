// `/model` form. It loads the same registry used by `texra models list`, then
// shows only the runnable entries. Before the first message it chooses the
// root model; on a run, during a response or between turns, it switches the
// conversation to a compatible model from its next model call. `←/→` adjusts the
// highlighted model's reasoning effort inline.

import { signal } from '@lit-labs/signals';
import { Box, Text, useInput } from 'ink';
import { Effect } from 'effect';
import { useState } from 'react';

import {
  effectiveReasoningPick,
  persistentHint,
  matchesModelChoice,
  REASONING_PICK_LABELS,
  reasoningPicks,
  type ReasoningPick,
} from '@texra/shared/model/modelPicker';
import {
  isModelOptionData,
  type AgentModelOption,
} from '@texra/shared/pickerOptions';
import { clampListIndex } from '@ui/wa/listInteraction';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { LEFT_RIGHT_KEYS } from '@cli/tui/ui/KeyHints';
import {
  cliModelItemDescription,
  formatCliNoRunnableModelsMessage,
  cliPickerModels,
  type CliPickerModel,
  type GetModelSwitchDisabledReason,
} from '@cli/runtime/models/modelAccess';
import {
  MODEL_SWITCH_WHILE_STARTING,
  chatModelOptions,
  type CliModelPick,
} from '../commands/handlers/modelCommands';
import { CHAT_KEY_RECOVERY } from '../commands/handlers/slashContext';
import { useSignal } from '../state/useSignal';
import { useChatProcess } from '../chatProcess';
import { AsyncListForm } from './_shared/ListForm';

interface ModelListFormProps {
  readonly currentModel: string;
  readonly availableRows: number;
  readonly selectable: boolean;
  readonly getModelSwitchDisabledReason: GetModelSwitchDisabledReason;
  readonly onSelect: (pick: CliModelPick) => void;
  readonly onClose: () => void;
}

/** Inline horizontal reasoning-level strip below the model list, matching the
 *  desktop/VS Code `<model-picker>` footer. */
function ReasoningPickStrip(props: {
  readonly levels: readonly ReasoningPick[];
  readonly activeLevel: ReasoningPick | undefined;
  readonly canAdjust: boolean;
  /** What the highlighted level costs, where that is not the usual. */
  readonly hint?: string;
  readonly compact?: boolean;
  readonly onStep: (direction: -1 | 1) => void;
}): React.JSX.Element {
  useInput(
    (_input, key) => {
      if (key.ctrl || key.meta) return;
      if (key.leftArrow) {
        props.onStep(-1);
      } else if (key.rightArrow) {
        props.onStep(1);
      }
    },
    { isActive: props.canAdjust },
  );

  const line = (
    <Text wrap="truncate-end">
      <Text dimColor>Reasoning level: </Text>
      {props.levels.map((level, index) => {
        const selected = level === props.activeLevel;
        const label = REASONING_PICK_LABELS[level];
        return (
          <Text key={level}>
            {index > 0 ? '  ' : ''}
            {selected ? (
              <Text bold color={COLOR_HINT}>
                [{label}]
              </Text>
            ) : (
              <Text dimColor>{label}</Text>
            )}
          </Text>
        );
      })}
    </Text>
  );
  if (props.compact) return line;
  return (
    <Box flexDirection="column" marginTop={1}>
      {line}
      {props.hint && <Text dimColor>{props.hint}</Text>}
    </Box>
  );
}

export function ModelListForm(props: ModelListFormProps): React.JSX.Element {
  const { roots } = useChatProcess();
  const [highlightedModel, setHighlightedModel] = useState<string | undefined>(
    undefined,
  );
  // Enter can arrive in the same input burst as an arrow, before React
  // paints the change. The key handlers and the strip read the same drafts.
  const [drafts] = useState(() =>
    signal<Readonly<Record<string, ReasoningPick>>>({}),
  );
  const draftEfforts = useSignal(drafts);

  return (
    <AsyncListForm<readonly CliPickerModel[], string>
      title="/model"
      loadingLabel="Loading models…"
      load={() =>
        Effect.flatMap(
          chatModelOptions(roots.config, props.currentModel),
          (models) =>
            cliPickerModels(models, props.getModelSwitchDisabledReason),
        )
      }
      list={(models) => {
        const activeModelRef = models.find(({ row }) =>
          matchesModelChoice(row, props.currentModel),
        )?.row.value;
        const enabled = (model: CliPickerModel) => model.disabledReason == null;
        // Match Select's initial highlight: active model when present & enabled,
        // otherwise the first enabled item.
        const focused =
          models.find(({ row }) => row.value === highlightedModel) ??
          models.find(
            (model) => model.row.value === activeModelRef && enabled(model),
          ) ??
          models.find(enabled) ??
          models[0];
        const focusedRow = focused?.row;
        const efforts = focusedRow?.efforts;
        const focusedLevels = efforts && reasoningPicks(efforts);
        const selected = (row: AgentModelOption) =>
          draftEfforts[row.value] ??
          (row.value === activeModelRef
            ? effectiveReasoningPick(props.currentModel, row.efforts)
            : row.efforts?.sent);
        const focusedEffort = focusedRow && selected(focusedRow);
        const canAdjustFocused =
          props.selectable &&
          focusedLevels !== undefined &&
          focused !== undefined &&
          enabled(focused);

        const stepFocusedEffort = (direction: -1 | 1): void => {
          if (!focusedRow || !focusedLevels) return;
          const previous = drafts.get();
          const level = previous[focusedRow.value] ?? focusedEffort;
          const currentIndex =
            level === undefined ? 0 : focusedLevels.indexOf(level);
          const startIndex = currentIndex >= 0 ? currentIndex : 0;
          const nextIndex = clampListIndex(
            startIndex + direction,
            focusedLevels.length,
          );
          const nextLevel = focusedLevels[nextIndex];
          if (nextLevel === undefined || nextLevel === level) return;
          drafts.set({ ...previous, [focusedRow.value]: nextLevel });
        };

        // A drafted level is the row's reasoning setting, so the list and the
        // strip never disagree.
        const items = models.map((model) => {
          const { row, disabledReason } = model;
          const draft =
            row.value === activeModelRef
              ? selected(row)
              : draftEfforts[row.value];
          return {
            value: row.value,
            label: row.label || row.value,
            description: cliModelItemDescription(
              row,
              disabledReason,
              draft === undefined || (isModelOptionData(row) && !row.reasoning)
                ? undefined
                : REASONING_PICK_LABELS[draft],
            ),
            disabled: !enabled(model),
          };
        });

        return {
          items,
          activeValue: activeModelRef,
          highlightedValue: focusedRow?.value,
          footer:
            focusedLevels === undefined ? null : (
              <ReasoningPickStrip
                levels={focusedLevels}
                activeLevel={focusedEffort}
                canAdjust={canAdjustFocused}
                hint={
                  focusedEffort === 'persistent'
                    ? persistentHint(focusedRow)
                    : undefined
                }
                onStep={stepFocusedEffort}
              />
            ),
          compactDetail:
            focusedLevels === undefined || focusedEffort === undefined ? (
              <Text dimColor>Available models</Text>
            ) : (
              <ReasoningPickStrip
                levels={focusedLevels}
                activeLevel={focusedEffort}
                canAdjust={canAdjustFocused}
                compact
                onStep={stepFocusedEffort}
              />
            ),
          extraHints: canAdjustFocused
            ? [{ key: LEFT_RIGHT_KEYS, action: 'reasoning level' }]
            : undefined,
        };
      }}
      availableRows={props.availableRows}
      onHighlightChange={setHighlightedModel}
      description={
        props.selectable
          ? undefined
          : `Available models. ${MODEL_SWITCH_WHILE_STARTING}`
      }
      emptyClosesOnEnter
      emptyMessage={formatCliNoRunnableModelsMessage(CHAT_KEY_RECOVERY)}
      action={props.selectable ? 'select' : 'close'}
      onSelect={(value, { data }) => {
        if (!props.selectable) {
          props.onClose();
          return;
        }
        const model = data.find(({ row }) => row.value === value)?.row;
        if (model) props.onSelect({ model, effort: drafts.get()[value] });
      }}
      onCancel={props.onClose}
    />
  );
}
