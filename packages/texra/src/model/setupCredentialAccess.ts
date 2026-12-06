import {
  decideRunModel,
  readModelOptions,
  type RunModelCandidate,
} from '@texra-ai/worldline/host';
import { Array as Arr, Effect } from 'effect';

import { modelConfig } from '@texra-ai/llm';
import { isModelOptionAvailable } from '@texra-ai/worldline/schemas';
import { modelOptionsFrom } from '@texra/model/modelOptions';
import type { ModelOptionData } from '@texra/shared/pickerOptions';
import { SETUP_MODEL_BY_PROVIDER } from '@texra/model/setupModelDefaults';
import {
  type SettingsStores,
  StateReadFailed,
} from '@texra-ai/worldline/plugins';

/**
 * Each provider's setup model as the picker judges it now, in the providers'
 * listed order: the one read behind the setup launch's model, the funnel's
 * credential answer and the welcome page's provider rows.
 */
export const readSetupModels = Effect.fn('readSetupModels')(function* (
  stores: SettingsStores,
) {
  const entries = Object.entries(SETUP_MODEL_BY_PROVIDER);
  const options = yield* readModelOptions(
    stores,
    entries.map(([, model]) => model),
  );
  return Arr.zipWith(entries, options, ([provider], option) => ({
    provider,
    option,
  }));
});

type SetupModels = Effect.Success<ReturnType<typeof readSetupModels>>;

/**
 * The setup assistant's launch model: the first provider setup model the
 * picker reports available, preferring one a subscription pays for.
 */
export const setupLaunchModelOf = Effect.fn('setupLaunchModelOf')(function* (
  setupModels: SetupModels,
) {
  const runnable = setupModels.filter(({ option }) =>
    isModelOptionAvailable(option),
  );
  const pick =
    runnable.find(({ option }) => option.usageRoute !== undefined) ??
    runnable[0];
  if (pick !== undefined) return pick.option.model;
  // A key that could not be read is neither a credential nor its absence:
  // with nothing runnable, the answer is unknown, not "none".
  const unreadable = setupModels.find(
    ({ option }) => option.availability === 'key-unreadable',
  );
  if (unreadable !== undefined) {
    return yield* new StateReadFailed({
      key: unreadable.provider,
      message: `Could not read the ${unreadable.provider} key, so whether setup has a model is unknown.`,
      cause: undefined,
    });
  }
  return null;
});

/** {@link setupLaunchModelOf} over a fresh read of the setup models. */
export const resolveSetupLaunchModel = (stores: SettingsStores) =>
  Effect.flatMap(readSetupModels(stores), setupLaunchModelOf);

/**
 * True when the setup launch has a model to launch with. A check that cannot
 * be answered fails typed: an unreadable store is not the fact "no
 * credential", and each caller decides what an unknown answer means for its
 * surface.
 */
export const hasUsableSetupCredential = (stores: SettingsStores) =>
  resolveSetupLaunchModel(stores).pipe(Effect.map((model) => model !== null));

/**
 * The picker's rows, read live: every visible model's (the harness's default
 * list), or those of `models`, one each, in order. Each row carries its
 * availability verdict, which every host words itself.
 */
export const loadModelOptions = (
  stores: SettingsStores,
  models?: readonly string[],
) => readModelOptions(stores, models).pipe(Effect.map(modelOptionsFrom));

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
  const listed = yield* loadModelOptions(stores);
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
      loadModelOptions(stores, [id]).pipe(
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
    decision?._tag === 'Fallback' ? decision.from.model : decision?.model;
  const failure = refused === undefined ? undefined : failed.get(refused);
  if (failure !== undefined) return yield* failure;
  return { decision, runnable, rows };
});
