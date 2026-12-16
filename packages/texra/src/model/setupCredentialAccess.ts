import { modelOptionsFor } from '@texra-ai/worldline/host';
import { PLAN_ROUTES } from '@texra-ai/llm';
import { Array as Arr, Effect } from 'effect';

import { isModelOptionAvailable } from '@texra-ai/worldline/schemas';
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
  read: Effect.Success<ReturnType<typeof modelOptionsFor>>,
) {
  const entries = Object.entries(SETUP_MODEL_BY_PROVIDER);
  const options = yield* read.named(entries.map(([, model]) => model));
  // An account can omit the usual probe model and still serve other models:
  // a provider whose subscription is switched on is judged by the first
  // model that subscription serves.
  const probed = Arr.zipWith(entries, options, ([provider], option) => ({
    provider,
    option,
    route:
      option.availability === 'unserved'
        ? read.plans.find(
            (plan) =>
              PLAN_ROUTES[plan].credential === 'session' &&
              PLAN_ROUTES[plan].provider === provider,
          )
        : undefined,
  }));
  const planOptions = probed.some(({ route }) => route !== undefined)
    ? yield* read.enabled
    : [];
  return probed.map(({ provider, option, route }) => ({
    provider,
    option:
      (route === undefined
        ? undefined
        : planOptions.find(({ usageRoute }) => usageRoute === route)) ?? option,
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
  // With nothing runnable, an unreadable credential leaves setup readiness unknown.
  const unreadable = setupModels.find(
    ({ option }) =>
      option.availability === 'key-unreadable' ||
      option.availability === 'session-unreadable',
  );
  if (unreadable !== undefined) {
    return yield* new StateReadFailed({
      key: unreadable.provider,
      message: `Could not read the ${unreadable.provider} credential, so whether setup has a model is unknown.`,
      cause: undefined,
    });
  }
  return null;
});

/** {@link setupLaunchModelOf} over a fresh read of the setup models. */
export const resolveSetupLaunchModel = (stores: SettingsStores) =>
  modelOptionsFor(stores).pipe(
    Effect.flatMap(readSetupModels),
    Effect.flatMap(setupLaunchModelOf),
  );

/**
 * True when the setup launch has a model to launch with. A check that cannot
 * be answered fails typed: an unreadable store is not the fact "no
 * credential", and each caller decides what an unknown answer means for its
 * surface.
 */
export const hasUsableSetupCredential = (stores: SettingsStores) =>
  resolveSetupLaunchModel(stores).pipe(Effect.map((model) => model !== null));
