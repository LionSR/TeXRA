/**
 * The model picker's own copy: the premium-pricing hint a row's tooltip and
 * badge carry, and the reasoning-level and run-mode labels. Plain data, so the settings
 * webview renders the same words the hosts build rows with.
 */
import {
  nearestEffort,
  ReasoningEffort,
  selectModel,
  type ReasoningMode,
} from '@texra-ai/llm';
import { getModelLabel, joinFacts } from '@texra-ai/worldline/schemas';
import type { ModelOptionData } from '@texra/shared/pickerOptions';

/**
 * Display labels for llm-zoo's reasoning efforts, written low → high. The key type keeps the record
 * exhaustive against the registry vocabulary.
 */
export const REASONING_LEVEL_LABELS: Record<ReasoningEffort, string> =
  Object.freeze({
    [ReasoningEffort.NONE]: 'None',
    [ReasoningEffort.MINIMAL]: 'Minimal',
    [ReasoningEffort.LOW]: 'Low',
    [ReasoningEffort.MEDIUM]: 'Medium',
    [ReasoningEffort.HIGH]: 'High',
    [ReasoningEffort.XHIGH]: 'Extra High',
    [ReasoningEffort.MAX]: 'Max',
  });
/** What each run mode a model selection can name reads as. */
const MODE_LABELS: Readonly<Record<ReasoningMode, string>> = Object.freeze({
  pro: 'Pro',
  persistent: 'Persistent (24h)',
});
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
    mode: mode === undefined ? undefined : MODE_LABELS[mode],
  };
}

/** A choice in a model's reasoning row: an effort level, or persistent
 *  reasoning, which takes no level. */
export type ReasoningPick = ReasoningEffort | 'persistent';

/** What the persistent choice reads as beside the levels. */
export const PERSISTENT_LABEL = MODE_LABELS.persistent;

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

/**
 * A model selection as a person reads it, the effort and mode it names
 * included: `GPT 6.1 Sol · High · Pro` for `openai/gpt-6.1-sol@high+pro`.
 * Two selections that run differently never read the same.
 */
export function modelSelectionLabel(model: string): string {
  const chip = modelChipFacts(model, undefined);
  return joinFacts([chip.label, chip.effort, chip.mode]);
}
