// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  API_KEY_PROVIDER_IDS,
  MODEL_CONFIGS,
  providerDisplayName,
} from '@texra-ai/llm';
import {
  getEnabledModels,
  getHelperModelName,
  modelOptionsFor,
} from '@texra-ai/worldline/host';
import type {
  ModelSelectionGroup,
  ModelSelectionItem,
} from '@texra/shared/settingsView/settingsViewMessages';
import { isExpensiveModel, modelOptionsFrom } from '@texra/model/modelOptions';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';

import { modelReleaseDate } from '@texra/model/modelReleaseDate';
import { SettingsRequestFailed } from './settingsHostBindings';

/**
 * Every model a person can switch on, with the selection read once: which
 * are enabled, and the one that cannot be switched off. The list the Models
 * tab and the terminal's `/config` both show, in its order: by provider,
 * each provider's newest release first, undated models last. It reads no
 * credential.
 */
export const enableableModelRows = Effect.fn('enableableModelRows')(function* (
  config: ConfigProvider,
) {
  const enabledSet = new Set(yield* getEnabledModels(config));
  const providers: readonly string[] = API_KEY_PROVIDER_IDS;
  const ordered = Object.values(MODEL_CONFIGS).toSorted(
    (a, b) =>
      providers.indexOf(a.provider) - providers.indexOf(b.provider) ||
      modelReleaseDate(b).localeCompare(modelReleaseDate(a)),
  );
  return ordered.map(({ ref, label, provider }) => {
    const isEnabled = enabledSet.has(ref);
    return {
      ref,
      label,
      // Catalogue placement is a stable registry fact, not the route a
      // request takes, which may change with credentials.
      provider,
      /** The provider's name as a person reads it. */
      providerLabel: providerDisplayName(provider),
      enabled: isEnabled,
      // The harness refuses to switch off the last enabled model.
      locked: isEnabled && enabledSet.size === 1,
    };
  });
});

/** One row of {@link enableableModelRows}. */
export type EnableableModelRow = Effect.Success<
  ReturnType<typeof enableableModelRows>
>[number];

/**
 * The Models page's full selection payload. The process's `AppState` holds
 * the models switched on and their reasoning levels; `config` holds the
 * helper model and the routing switches the availability read resolves, so
 * the rows show the values a run will honor. The process `Secrets` and its
 * subscription accounts hold the credentials behind each option's
 * availability.
 */
export const buildModelSelectionPage = Effect.fn('buildModelSelectionPage')(
  function* (config: ConfigProvider) {
    // Each row judged once by the computation every picker reads
    // (`modelOptionsFor`). Each one's source is an API-key provider, so it
    // lands in a provider group below; the catalogue test in
    // `ComputeModelOptions.vitest.ts` fails an llm-zoo bump that breaks this.
    const catalog = yield* enableableModelRows(config);
    const read = yield* modelOptionsFor(config);
    const options = yield* read.named(catalog.map((row) => row.ref));
    const rows = modelOptionsFrom(options);

    const groups = new Map<string, ModelSelectionItem[]>();
    for (const [index, decided] of options.entries()) {
      const option = rows[index];
      const row = catalog[index];
      if (!option || !row || !('config' in decided)) continue;

      const item: ModelSelectionItem = {
        ...option,
        enabled: row.enabled,
        locked: row.locked,
        isExpensive: isExpensiveModel(decided.published.outputPrice),
      };
      const group = groups.get(row.provider);
      if (group) group.push(item);
      else groups.set(row.provider, [item]);
    }

    const helperModel = yield* getHelperModelName(config);
    // TeXRA's catalog names a default, so none is a broken catalog, said
    // instead of shown as an empty select.
    if (helperModel === undefined)
      return yield* new SettingsRequestFailed({
        message: 'The settings catalog names no default helper model.',
      });
    const items = [...groups.values()].flat();
    const enabled = items.filter((item) => item.enabled);
    // The helper model runs whether or not it is enabled; keep it a choice
    // so the select is never blank.
    const helper = enabled.some((item) => item.value === helperModel)
      ? undefined
      : (items.find((item) => item.value === helperModel) ?? {
          value: helperModel,
          label: helperModel,
        });
    const helperChoices = [...(helper ? [helper] : []), ...enabled].map(
      ({ value, label }) => ({ value, label }),
    );
    return {
      groups: Array.from(groups, ([provider, models]): ModelSelectionGroup => ({
        provider,
        label: providerDisplayName(provider),
        models,
      })),
      helperChoices,
      helperModel,
    };
  },
);
