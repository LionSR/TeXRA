/**
 * The model picker's rows: each model's option (`readModelOptions`, the
 * harness's), worded for display — label, source, context window, prices,
 * tooltip, reasoning column and route badge — and the model a launch takes
 * over them. Pure.
 */

import {
  hint,
  kimiCodeServing,
  type ModelConfig,
  providerDisplayName,
} from '@texra-ai/llm';
import {
  EXPENSIVE_MODEL_HINT,
  REASONING_LEVEL_LABELS,
} from '@texra/shared/model/modelPicker';
import type { ModelOptionData } from '@texra/shared/pickerOptions';
import {
  decideRunModel,
  type ModelVerdict,
  type RunModelCandidate,
  type RunModelDecision,
} from '@texra-ai/worldline/host';
import {
  formatCompactTokenCount,
  formatCostUsd,
  isModelOptionAvailable,
} from '@texra-ai/worldline/schemas';

/** Format per-million input and output prices for display. */
function formatCost(
  inputPrice: number | undefined,
  outputPrice: number | undefined,
): string | undefined {
  if (inputPrice === undefined || outputPrice === undefined) return undefined;
  return `${formatCostUsd(inputPrice)}/${formatCostUsd(outputPrice)}`;
}

/**
 * Price-based "fast first response" hint: models strictly under $1/M input
 * are small, fast, cheap variants that make a reasonable first try. Pricing
 * is the one source of truth, which avoids the substring-match foot-guns of
 * earlier name-based versions (matching `gemini*`, `minimax*` by accident).
 * Capable mid-range models (Sonnet at $3/M) are deliberately not "fast" in
 * this latency sense.
 */
const FAST_FIRST_RESPONSE_PRICE_CEILING = 1;

/** Hint prepended to a fast model's picker tooltip. */
const FAST_FIRST_RESPONSE_HINT = 'Fast first response — good for quick replies';

/**
 * Whether a model's input price qualifies it as a fast first-try pick.
 * Undefined prices (unpriced, local, custom) are not fast.
 */
export function isFastFirstResponseModel(
  inputPrice: number | undefined,
): boolean {
  return (
    inputPrice !== undefined && inputPrice < FAST_FIRST_RESPONSE_PRICE_CEILING
  );
}

/**
 * Models whose API pricing is high enough that the picker warns about it.
 *
 * The test is the output price, not the name: a model's name does not say
 * whether it is a Pro tier. Pro-tier models price output at $80+ per 1M, and
 * every other model is cheaper, so $80 separates the two.
 */
const EXPENSIVE_OUTPUT_PRICE_FLOOR = 80;

/**
 * Whether API use of a model is expensive enough to warn about. Undefined
 * prices (unpriced, local, custom) are not expensive.
 */
export function isExpensiveModel(outputPrice: number | undefined): boolean {
  return (
    outputPrice !== undefined && outputPrice >= EXPENSIVE_OUTPUT_PRICE_FLOOR
  );
}

/** The model tooltip: the registry's hint behind a pricing hint, if any. */
function modelHint(config: ModelConfig): string {
  const base = hint(config);
  let prefix: string | undefined;
  if (isExpensiveModel(config.outputPrice)) prefix = EXPENSIVE_MODEL_HINT;
  else if (isFastFirstResponseModel(config.inputPrice))
    prefix = FAST_FIRST_RESPONSE_HINT;
  if (prefix === undefined) return base;
  return base ? `${prefix} | ${base}` : prefix;
}

/**
 * The reasoning column of a model row: what a run on the row's route sends
 * (`ModelVerdict.reasoning`, the bind's own decision). The saved level, else
 * the default; a saved level the route cannot send names the level it sends
 * instead; `(fixed)` where the route offers no choice; the refusal a run
 * would fail with; nothing for a model that does not reason there.
 */
function reasoningLevelLabel(
  option: Extract<ModelVerdict, { config: ModelConfig }>,
): string | undefined {
  const { reasoning, savedEffort } = option;
  if (reasoning === undefined) return undefined;
  const { sent } = reasoning;
  if ('refused' in sent) return sent.refused;
  if (sent.effort === undefined) return 'Default';
  const level = REASONING_LEVEL_LABELS[sent.effort];
  if (reasoning.efforts.length <= 1) return `${level} (fixed)`;
  if (savedEffort === undefined) return `Default (${level})`;
  if (savedEffort === sent.effort) return level;
  // The route substitutes the saved level: show what a run sends.
  return `${level} (${REASONING_LEVEL_LABELS[savedEffort]} unavailable)`;
}

/** One verdict as a picker row. */
function optionRow(verdict: ModelVerdict): ModelOptionData {
  const { model, availability, unavailableReason } = verdict;
  if (!('config' in verdict)) {
    return { value: model, label: model, availability, unavailableReason };
  }
  const { config, source, usageRoute } = verdict;
  const reasoning = reasoningLevelLabel(verdict);
  const route = verdict.reasoning;
  // A choice of level exists only where the route carries more than one.
  const efforts =
    route === undefined || route.efforts.length <= 1
      ? undefined
      : {
          levels: [...route.efforts],
          ...(!('refused' in route.fallback) &&
            route.fallback.effort !== undefined && {
              fallback: route.fallback.effort,
            }),
          ...(!('refused' in route.sent) &&
            route.sent.effort !== undefined && { sent: route.sent.effort }),
        };
  // The row's identity stays the base model; the badge names the route.
  const routeLabel =
    kimiCodeServing(config) === 'with-plan'
      ? `Via ${providerDisplayName(source)}`
      : undefined;
  // The row ships the verdict (its kind, why it cannot run, and the
  // subscription that pays); each surface labels the kind
  // (`modelAvailabilityLabel`).
  return {
    value: model,
    label: config.label,
    provider: source,
    context:
      config.contextWindow === undefined
        ? undefined
        : formatCompactTokenCount(config.contextWindow),
    cost: formatCost(config.inputPrice, config.outputPrice),
    // The tooltip describes the model as published; the window and prices
    // are the ones it runs with on its route.
    hint: modelHint(verdict.published),
    ...(reasoning ? { reasoning } : {}),
    ...(efforts ? { efforts } : {}),
    ...(routeLabel ? { routeLabel } : {}),
    availability,
    ...(unavailableReason === undefined ? {} : { unavailableReason }),
    ...(usageRoute === undefined ? {} : { usageRoute }),
  };
}

/** The picker rows for every visible model, in the order they are shown. */
export function modelOptionsFrom(
  options: readonly ModelVerdict[],
): ModelOptionData[] {
  return options.map(optionRow);
}

/** What a launch's model choice decided, over which rows. */
interface LaunchModelChoice {
  /** `null` when no candidate names a model and none can run. */
  readonly decision: RunModelDecision | null;
  /** The models that can run now, in row order; the first is the default
   *  a candidate that cannot run falls back to. */
  readonly runnable: readonly string[];
}

/**
 * The model a launch takes from its candidates, over rows that say what can
 * run now: the highest-precedence candidate if its row can run, else what
 * its reason allows (`decideRunModel`), with the first runnable row as the
 * fallback. A candidate matches a row by its exact value.
 */
export function decideLaunchModel(
  rows: readonly Pick<ModelOptionData, 'value' | 'availability'>[],
  candidates: readonly RunModelCandidate[],
): LaunchModelChoice {
  const runnable = rows.filter(isModelOptionAvailable).map((row) => row.value);
  const decision = decideRunModel(
    [...candidates, { model: runnable[0], reason: 'access-list-default' }],
    (model) => runnable.includes(model),
  );
  return { decision, runnable };
}
