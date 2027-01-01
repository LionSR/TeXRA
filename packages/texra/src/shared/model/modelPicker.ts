/**
 * The model picker's own copy: the premium-pricing hint a row's tooltip and
 * badge carry, and what a chip says of a selection on the host's row for it.
 * Plain data, so the settings webview renders the same words the hosts build
 * rows with.
 */
import {
  modelRefOf,
  nearestEffort,
  PERSISTENT_DEADLINE,
  selectModel,
  type ReasoningEffort,
} from '@texra-ai/llm';
import {
  getModelLabel,
  REASONING_LEVEL_LABELS,
  REASONING_MODE_LABELS,
} from '@texra-ai/worldline/schemas';
import {
  isModelOptionData,
  type AgentModelOption,
  type ModelOptionData,
} from '@texra/shared/pickerOptions';

/** Hint prepended to an expensive model's picker tooltip, and its badge. */
export const EXPENSIVE_MODEL_HINT = 'Premium API pricing';

/** Persistent reasoning replaces a fixed effort for one conversation. */
export type ReasoningPick = ReasoningEffort | 'persistent';

/** Labels shared by the composer and the terminal pickers. */
export const REASONING_PICK_LABELS = Object.freeze({
  ...REASONING_LEVEL_LABELS,
  persistent: REASONING_MODE_LABELS.persistent,
});

/** How long a persistent turn may run, as the hint says it. */
const PERSISTENT_SPAN = `${PERSISTENT_DEADLINE.ms / 3_600_000} hours`;

/** Which account pays and who manages the turn's clock. */
export function persistentHint(row: AgentModelOption | undefined): string {
  const usageRoute = row && isModelOptionData(row) ? row.usageRoute : undefined;
  return usageRoute === 'chatgpt-subscription'
    ? `Uses your ChatGPT subscription. TeXRA tracks up to ${PERSISTENT_SPAN} per turn. This can use more of your plan.`
    : `Uses your OpenAI API key for up to ${PERSISTENT_SPAN}. Token costs can be substantially higher.`;
}

/** Choices available for the model, in display order. */
export function reasoningPicks(
  efforts: NonNullable<ModelOptionData['efforts']>,
): readonly ReasoningPick[] {
  return efforts.persistent
    ? [...efforts.levels, 'persistent']
    : efforts.levels;
}

/** The active choice, using the route's nearest level for an explicit
 *  effort and its saved or default level when the selection omits one. */
export function effectiveReasoningPick(
  selected: string,
  efforts: ModelOptionData['efforts'],
): ReasoningPick | undefined {
  const variant = efforts?.variants?.find(({ value }) => value === selected);
  if (variant) return variant.level;
  const request = selectModel(selected)?.request;
  if (request?.mode === 'persistent') return 'persistent';
  const named = request?.effort;
  if (named === undefined) return efforts?.sent;
  if (efforts === undefined || named === 'none') return named;
  // Turning thinking off is no level of it: a model that has only that is
  // thinking, at no level.
  return nearestEffort(
    efforts.levels.filter((level) => level !== 'none'),
    named,
  );
}

/**
 * What a model chip says of `selected`: its name, the reasoning level it runs
 * at and the mode it runs in. `row` is the host's row for the model;
 * a model the host does not list, or has not listed yet, is named as itself
 * at the level it names. Shared by the desktop/VS Code picker and the CLI
 * TUI's status bar.
 */
export function modelChipFacts(
  selected: string,
  row: Pick<ModelOptionData, 'label' | 'efforts'> | undefined,
): {
  readonly label: string;
  readonly effort: string | undefined;
  readonly mode: string | undefined;
} {
  const level = effectiveReasoningPick(selected, row?.efforts);
  const mode = selectModel(selected)?.request.mode;
  return {
    label: row?.label ?? getModelLabel(selected),
    effort:
      level === undefined || level === 'persistent'
        ? undefined
        : REASONING_LEVEL_LABELS[level],
    mode: mode === undefined ? undefined : REASONING_MODE_LABELS[mode],
  };
}

/** A CLI can give each effort its own model id. The picker still shows
 * one row for that model. */
export function matchesModelChoice(
  row: AgentModelOption,
  selected: string,
): boolean {
  return (
    modelRefOf(row.value) === modelRefOf(selected) ||
    (row.efforts?.variants?.some(({ value }) => value === selected) ?? false)
  );
}

/** Use the CLI's variant when supplied. Otherwise format the level on
 * the model reference, keeping a selected +pro mode on the same model. */
export function modelChoiceAt(
  row: Pick<AgentModelOption, 'value' | 'efforts'>,
  level: ReasoningPick,
  currentSelected: string | undefined,
): string {
  const variant = row.efforts?.variants?.find((item) => item.level === level);
  if (variant) return variant.value;
  const ref = modelRefOf(row.value);
  if (level === 'persistent') return `${ref}+persistent`;
  const current = currentSelected ? selectModel(currentSelected) : undefined;
  const pro = current?.config.ref === ref && current.request.mode === 'pro';
  return `${ref}@${level}${pro ? '+pro' : ''}`;
}
