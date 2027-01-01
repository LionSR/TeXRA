/** Browser-safe presentation helpers for persisted model identifiers. */

// Third-party imports
import {
  modelConfig,
  ReasoningEffort,
  selectModel,
  wireReasoning,
  type ReasoningMode,
} from '@texra-ai/llm';

// Local imports - utils
import { joinFacts } from '@utils/text/stringUtils';

/** Resolve a persisted model id to its static user-facing catalogue label. */
export function getModelLabel(model: string): string {
  return modelConfig(model)?.label ?? model;
}

/**
 * What each reasoning effort reads as, written low → high. The key type
 * keeps the record exhaustive against the registry vocabulary.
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
export const REASONING_MODE_LABELS: Readonly<Record<ReasoningMode, string>> =
  Object.freeze({
    pro: 'Pro',
    persistent: 'Persistent (24h)',
  });

/**
 * A model selection as a person reads it, the effort and mode it names
 * included: `GPT 6.1 Sol · High · Pro` for `openai/gpt-6.1-sol@high+pro`.
 * Two selections that run differently never read the same. A persistent
 * selection sends no effort, so it names none. It states the selection as
 * written: a route that lacks the named effort runs its nearest one, which
 * only a picker holding the route's levels can say.
 */
export function modelSelectionLabel(model: string): string {
  const selected = selectModel(model);
  const request = selected?.request;
  const effort = request?.mode === 'persistent' ? undefined : request?.effort;
  // A level named on a model that has none only says it thinks.
  const levels = selected
    ? wireReasoning(selected.config).acceptedEfforts.filter(
        (level) => level !== ReasoningEffort.NONE,
      )
    : [];
  const named =
    effort === ReasoningEffort.NONE || levels.length > 0 ? effort : undefined;
  return joinFacts([
    getModelLabel(model),
    named && REASONING_LEVEL_LABELS[named],
    request?.mode && REASONING_MODE_LABELS[request.mode],
  ]);
}
