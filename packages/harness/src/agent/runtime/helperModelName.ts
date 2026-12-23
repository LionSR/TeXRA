import { Effect } from 'effect';
import { modelRefOf } from '@texra-ai/llm';
import { withLogChannel } from '@logger/effectLog';
import { getEnabledModels, modelOptionsFor } from '@model/computeModelOptions';
import { Settings } from '@shared/config/settings';
import type { ConfigProvider } from '@shared/config/settings';
import { HELPER_MODEL_SETTING } from '@shared/state/stateSettings';

const CHANNEL = 'helperModel';

/**
 * The helper model a run, a merge, or the Models tab uses: the configured
 * choice while it is enabled, else the catalog's default for the setting;
 * `undefined` when neither names one, and a run's helper calls use its own
 * model. The harness names no default: an app's catalog supplies its own
 * (`settingsCatalog`'s `defaults`). That default is always accepted because it
 * serves internal auxiliary tasks, not user-facing generation; a disabled
 * choice falls back to it, never to the first picker model, which is a
 * premium default.
 *
 * The one resolution of the chain: every surface that shows or uses the
 * helper model reads it here, from the config the caller holds.
 */
export const getHelperModelName = Effect.fn('getHelperModelName')(function* (
  config: ConfigProvider,
) {
  const configured = Settings.get(config, HELPER_MODEL_SETTING)?.trim();
  const fallback = Settings.defaultOf(config.catalog, HELPER_MODEL_SETTING);
  if (configured === undefined || configured === fallback) return fallback;
  const enabled = yield* getEnabledModels(config);
  return enabled.includes(modelRefOf(configured)) ? configured : fallback;
});

/**
 * The model a helper task runs on: the helper model ({@link getHelperModelName})
 * while it can serve, else `fallback`, the model the asking run or launch
 * already has. A user who can reach only that model's provider still gets
 * the helper task without the setting being rewritten for them; the swap
 * from a helper they chose is logged. With no helper model the answer is
 * `fallback`, and with neither `undefined`.
 *
 * `config` is the asking session's, so the preference and the availability
 * answer are the ones the run itself reads.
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
