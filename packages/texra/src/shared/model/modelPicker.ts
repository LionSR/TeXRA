/**
 * The model picker's own copy: the premium-pricing hint a row's tooltip and
 * badge carry, and the reasoning-level labels. Plain data, so the settings
 * webview renders the same words the hosts build rows with.
 */
import { nearestEffort, ReasoningEffort, selectModel } from '@texra-ai/llm';
import { getModelLabel, joinFacts } from '@texra-ai/worldline/schemas';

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
  const named = selectModel(selected)?.request.effort;
  if (named === undefined) return efforts?.sent;
  return efforts === undefined ? named : nearestEffort(efforts.levels, named);
}

/** The model a selection names without its effort or mode, for matching a
 *  host's rows; a string that names no model is returned as written. */
export function modelRefOf(model: string): string {
  return selectModel(model)?.config.ref ?? model;
}

/**
 * Format `ref` at `level`, preserving any active `+mode` (such as `+pro`)
 * when `currentSelected` names the same model.
 */
export function modelChoiceWithEffort(
  ref: string,
  level: ReasoningEffort,
  currentSelected?: string,
): string {
  const current = currentSelected ? selectModel(currentSelected) : undefined;
  const mode = current?.config.ref === ref ? current.request.mode : undefined;
  return `${ref}@${level}${mode ? `+${mode}` : ''}`;
}

/**
 * A model selection as a person reads it, the effort and mode it names
 * included: `GPT 6.1 Sol · High · Pro` for `openai/gpt-6.1-sol@high+pro`.
 * Two selections that run differently never read the same.
 */
export function modelSelectionLabel(model: string): string {
  const request = selectModel(model)?.request;
  return joinFacts([
    getModelLabel(model),
    request?.effort !== undefined && REASONING_LEVEL_LABELS[request.effort],
    request?.mode === 'pro' ? 'Pro' : request?.mode,
  ]);
}
