/**
 * The model picker's rows: each model's option (`modelOptionsFor`, the
 * harness's), worded for display — label, source, context window, prices,
 * tooltip, reasoning column and route badge — the live read of them every
 * host's picker takes, and the launch model chosen over them.
 */

import { Effect, Schema } from 'effect';

import {
  hint,
  kimiCodeServing,
  modelConfig,
  type ModelConfig,
  providerDisplayName,
} from '@texra-ai/llm';
import {
  EXPENSIVE_MODEL_HINT,
  modelChipFacts,
} from '@texra/shared/model/modelPicker';
import type { ModelOptionData } from '@texra/shared/pickerOptions';
import {
  decideRunModel,
  modelOptionsFor,
  type ModelVerdict,
  type RunModelCandidate,
} from '@texra-ai/worldline/host';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import {
  formatCompactTokenCount,
  formatCostUsd,
  isModelOptionAvailable,
  REASONING_LEVEL_LABELS,
  type StateKey,
} from '@texra-ai/worldline/schemas';

/** Bot's own picker selection, shared by its entry points. */
export const BOT_MODEL = Object.freeze({
  key: 'bot.model',
  schema: Schema.NonEmptyString,
} satisfies StateKey<string>);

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
function isFastFirstResponseModel(inputPrice: number | undefined): boolean {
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
 * instead; `(fixed)` where the route offers no choice; the error a run
 * would fail with; nothing for a model that does not reason there.
 */
function reasoningLevelLabel(
  option: Extract<ModelVerdict, { config: ModelConfig }>,
): string | undefined {
  const { reasoning, savedEffort } = option;
  if (reasoning === undefined) return undefined;
  const { sent } = reasoning;
  if ('refused' in sent) return sent.refused;
  if (sent.effort === undefined)
    return modelChipFacts(option.model, undefined).mode ?? 'Default';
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
          ...(config.modes?.includes('persistent') && { persistent: true }),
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

/**
 * The picker's rows, read live: every visible model's (the harness's default
 * list), or those of `models`, one each, in order. Each row carries its
 * availability verdict, which every host words itself.
 */
export const loadModelOptions = (
  stores: SettingsStores,
  models?: readonly string[],
) =>
  modelOptionsFor(stores).pipe(
    Effect.flatMap((read) =>
      models === undefined ? read.enabled : read.named(models),
    ),
    Effect.map(modelOptionsFrom),
  );

/**
 * The model a launch takes from its candidates, over what this user can run
 * now: the picker's rows, plus a row for each candidate the catalog
 * describes but the picker does not list, since a model need not be enabled
 * to run. Each such row is read on its own, and a read that fails fails the
 * choice only when the decision lands on that candidate, so a sibling's
 * failure never refuses a launch that does not need it. The highest-precedence
 * candidate takes its row if the row can run, else what its reason allows
 * (`decideRunModel`), with the first runnable row as the fallback; a
 * candidate matches a row by its exact value. `runnable` is the models that
 * can run now, in row order; `decision` is `null` when no candidate names a
 * model and none can run.
 */
export const chooseLaunchModel = Effect.fn('chooseLaunchModel')(function* (
  stores: SettingsStores,
  candidates: readonly RunModelCandidate[],
) {
  const read = yield* modelOptionsFor(stores);
  const listed = modelOptionsFrom(yield* read.enabled);
  const unlisted = [
    ...new Set(
      candidates.flatMap(({ model }) => {
        const id = model?.trim();
        return id &&
          modelConfig(id) !== undefined &&
          !listed.some((row) => row.value === id)
          ? [id]
          : [];
      }),
    ),
  ];
  const [readable, failures] = yield* Effect.partition(
    unlisted,
    (id) =>
      read.named([id]).pipe(
        Effect.map(modelOptionsFrom),
        Effect.mapError((failure) => [id, failure] as const),
      ),
    { concurrency: 'unbounded' },
  );
  const rows: ModelOptionData[] = [...listed, ...readable.flat()];
  const failed = new Map(failures);
  const runnable = rows.filter(isModelOptionAvailable).map((row) => row.value);
  const decision = decideRunModel(
    [...candidates, { model: runnable[0], reason: 'access-list-default' }],
    (model) => runnable.includes(model),
  );
  // The candidate the decision could not run: why is in its row, so a row
  // that could not be read is the failure itself.
  const refused =
    decision?._tag === 'Fallback' ? decision.from : decision?.model;
  const failure = refused === undefined ? undefined : failed.get(refused);
  if (failure !== undefined) return yield* failure;
  return { decision, runnable, rows };
});
