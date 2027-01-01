/**
 * The model picker's rows: each model's option (`modelOptionsFor`, the
 * harness's), worded for display — label, source, context window, prices,
 * tooltip, reasoning column and route badge — the live read of them every
 * host's picker takes, and the launch model chosen over them.
 */

import { Effect, Schema } from 'effect';

import {
  hint,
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
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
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

/**
 * Whether API use of a model is expensive enough to warn about: Pro-tier
 * models price output at $80+ per 1M, and every other model is cheaper.
 * Undefined prices (unpriced, local, custom) are not expensive.
 */
export function isExpensiveModel(outputPrice: number | undefined): boolean {
  return outputPrice !== undefined && outputPrice >= 80;
}

/** The model tooltip: the registry's hint behind a pricing hint, if any.
 *  Models under $1/M input are small, fast variants for a first try. */
function modelHint(config: ModelConfig): string {
  const { inputPrice } = config;
  let prefix = '';
  if (isExpensiveModel(config.outputPrice)) prefix = EXPENSIVE_MODEL_HINT;
  else if (inputPrice !== undefined && inputPrice < 1)
    prefix = 'Fast first response — good for quick replies';
  return [prefix, hint(config)].filter(Boolean).join(' | ');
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
export function modelOptionFrom(verdict: ModelVerdict): ModelOptionData {
  const { model, availability, unavailableReason } = verdict;
  if (!('config' in verdict)) {
    return { value: model, label: model, availability, unavailableReason };
  }
  const { config, source, usageRoute } = verdict;
  const { inputPrice, outputPrice } = config;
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
  return {
    value: model,
    label: config.label,
    provider: source,
    context: formatCompactTokenCount(config.contextWindow),
    cost:
      inputPrice === undefined || outputPrice === undefined
        ? undefined
        : `${formatCostUsd(inputPrice)}/${formatCostUsd(outputPrice)}`,
    // The tooltip describes the model as published; the window and prices
    // are the ones it runs with on its route.
    hint: modelHint(verdict.published),
    ...(reasoning ? { reasoning } : {}),
    ...(efforts ? { efforts } : {}),
    // The row's identity stays the base model; the badge names the route.
    ...(config.kimiSubscription === true && {
      routeLabel: `Via ${providerDisplayName(source)}`,
    }),
    availability,
    ...(unavailableReason === undefined ? {} : { unavailableReason }),
    ...(usageRoute === undefined ? {} : { usageRoute }),
  };
}

/** The picker rows for every visible model, in the order they are shown. */
export function modelOptionsFrom(
  options: readonly ModelVerdict[],
): ModelOptionData[] {
  return options.map(modelOptionFrom);
}

/**
 * The picker's rows, read live: every visible model's (the harness's default
 * list), or those of `models`, one each, in order. Each row carries its
 * availability verdict, which every host words itself.
 */
export const loadModelOptions = (
  config: ConfigProvider,
  models?: readonly string[],
) =>
  modelOptionsFor(config).pipe(
    Effect.flatMap((read) =>
      models === undefined ? read.enabled : read.named(models),
    ),
    Effect.map(modelOptionsFrom),
  );

/**
 * The model a launch takes from its candidates (`decideRunModel`), over what
 * this user can run now: the picker's rows, plus a row for each candidate the
 * catalog describes but the picker does not list, since a model need not be
 * enabled to run. Each such row is read on its own, and a failed read fails
 * the choice only when the decision lands on that candidate. The first
 * runnable row is the fallback; `decision` is `null` when no candidate names
 * a model and none can run.
 */
export const chooseLaunchModel = Effect.fn('chooseLaunchModel')(function* (
  config: ConfigProvider,
  candidates: readonly RunModelCandidate[],
) {
  const read = yield* modelOptionsFor(config);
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
  const refused =
    decision?._tag === 'Fallback' ? decision.from : decision?.model;
  const failure = refused === undefined ? undefined : failed.get(refused);
  if (failure !== undefined) return yield* failure;
  return { decision, runnable, rows };
});
