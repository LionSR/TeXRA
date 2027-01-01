import { Effect } from 'effect';
import { modelRefOf } from '@texra-ai/llm';
import { withLogChannel } from '@logger/effectLog';
import { getEnabledModels, modelOptionsFor } from '@model/computeModelOptions';
import { Settings, type ConfigProvider } from '@shared/config/settings';
import { HELPER_MODEL_SETTING } from '@shared/state/stateSettings';

const CHANNEL = 'helperModel';

/**
 * The helper model: the configured choice while it is enabled, else the app
 * catalog's default for the setting; `undefined` when neither names one. The
 * default is accepted without being enabled, as it serves auxiliary tasks; a
 * disabled choice falls back to it, never to the first picker model, which is a
 * premium default.
 */
export const getHelperModelName = Effect.fn('getHelperModelName')(function* (
  config: ConfigProvider,
) {
  const configured = Settings.get(config, HELPER_MODEL_SETTING);
  const fallback = Settings.defaultOf(config.catalog, HELPER_MODEL_SETTING);
  if (configured === undefined || configured === fallback) return fallback;
  const enabled = yield* getEnabledModels(config);
  return enabled.includes(modelRefOf(configured)) ? configured : fallback;
});

/**
 * The model a helper task runs on: the helper model ({@link
 * getHelperModelName}) while it can serve, else `fallback`, the model the
 * asking run or launch already has. The swap from a helper the person chose is
 * logged.
 */
export const servableHelperModel = Effect.fn('servableHelperModel')(function* (
  config: ConfigProvider,
  fallback: string | undefined,
) {
  const helperModel = yield* getHelperModelName(config);
  if (helperModel === undefined) return fallback;
  if (fallback === undefined || fallback === helperModel) return helperModel;
  const options = yield* modelOptionsFor(config);
  const [option] = yield* options.named([helperModel]);
  const unavailable = option?.unavailableReason;
  if (!unavailable) return helperModel;
  const chosen =
    helperModel !== Settings.defaultOf(config.catalog, HELPER_MODEL_SETTING);
  // The catalog's default may name a provider the user never set up, which
  // is no fault to report on every run.
  yield* Effect.logWithLevel(chosen ? 'Warn' : 'Debug')(
    `Using ${fallback}: helper model ${helperModel} is unavailable. ${unavailable}`,
  ).pipe(withLogChannel(CHANNEL));
  return fallback;
});
