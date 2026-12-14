import {
  readModelOptions,
  SubscriptionPreference,
} from '@texra-ai/worldline/host';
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
  stores: SettingsStores,
) {
  const entries = Object.entries(SETUP_MODEL_BY_PROVIDER);
  const options = yield* readModelOptions(
    stores,
    entries.map(([, model]) => model),
  );
  const openai = options.find(
    ({ model }) => model === SETUP_MODEL_BY_PROVIDER.openai,
  );
  // An account can omit the usual probe model and still serve other models.
  const planModel =
    openai?.availability === 'unserved' &&
    SubscriptionPreference.get('chatgpt', stores)
      ? (yield* readModelOptions(stores)).find(
          ({ usageRoute }) => usageRoute === 'chatgpt-subscription',
        )
      : undefined;
  return Arr.zipWith(entries, options, ([provider], option) => ({
    provider,
    option: provider === 'openai' ? (planModel ?? option) : option,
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
  Effect.flatMap(readSetupModels(stores), setupLaunchModelOf);

/**
 * True when the setup launch has a model to launch with. A check that cannot
 * be answered fails typed: an unreadable store is not the fact "no
 * credential", and each caller decides what an unknown answer means for its
 * surface.
 */
export const hasUsableSetupCredential = (stores: SettingsStores) =>
  resolveSetupLaunchModel(stores).pipe(Effect.map((model) => model !== null));
