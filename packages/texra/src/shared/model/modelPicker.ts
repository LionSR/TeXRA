/**
 * The model picker's own copy: the premium-pricing hint a row's tooltip and
 * badge carry, and what a chip says of a selection on the host's row for it.
 * Plain data, so the settings webview renders the same words the hosts build
 * rows with.
 */
import {
  nearestEffort,
  selectModel,
  type ReasoningEffort,
} from '@texra-ai/llm';
import {
  getModelLabel,
  REASONING_LEVEL_LABELS,
  REASONING_MODE_LABELS,
} from '@texra-ai/worldline/schemas';
import type { ModelOptionData } from '@texra/shared/pickerOptions';

/** Hint prepended to an expensive model's picker tooltip, and its badge. */
export const EXPENSIVE_MODEL_HINT = 'Premium API pricing';

/**
 * The reasoning level `selected` runs at on a route with `efforts`: the
 * explicit `@effort` on `selected` (snapped to the route's nearest accepted
 * level when the route lacks it), else what the route sends by default/saved
 * preference. Shared by the desktop/VS Code picker and the CLI TUI.
 */
export function effectiveReasoningLevel(
  selected: string,
  efforts:
    | {
        readonly levels: readonly ReasoningEffort[];
        readonly sent?: ReasoningEffort;
      }
    | undefined,
): ReasoningEffort | undefined {
  const request = selectModel(selected)?.request;
  if (request?.mode === 'persistent') return undefined;
  const named = request?.effort;
  if (named === undefined) return efforts?.sent;
  return efforts === undefined ? named : nearestEffort(efforts.levels, named);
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
  const level = effectiveReasoningLevel(selected, row?.efforts);
  const mode = selectModel(selected)?.request.mode;
  return {
    label: row?.label ?? getModelLabel(selected),
    effort: level === undefined ? undefined : REASONING_LEVEL_LABELS[level],
    mode: mode === undefined ? undefined : REASONING_MODE_LABELS[mode],
  };
}

/** A choice in a model's reasoning row: an effort level, or persistent
 *  reasoning, which takes no level. */
export type ReasoningPick = ReasoningEffort | 'persistent';

/** What the persistent choice reads as beside the levels. */
export const PERSISTENT_LABEL = REASONING_MODE_LABELS.persistent;

/** Whether `selected` runs persistent reasoning. */
export const runsPersistent = (selected: string): boolean =>
  selectModel(selected)?.request.mode === 'persistent';

/**
 * Format `ref` at `level`, preserving `+pro` when `currentSelected` names
 * the same model; persistent reasoning is `ref+persistent`.
 */
export function modelChoiceAt(
  ref: string,
  level: ReasoningPick,
  currentSelected?: string,
): string {
  if (level === 'persistent') return `${ref}+persistent`;
  const current = currentSelected ? selectModel(currentSelected) : undefined;
  const pro = current?.config.ref === ref && current.request.mode === 'pro';
  return `${ref}@${level}${pro ? '+pro' : ''}`;
}
