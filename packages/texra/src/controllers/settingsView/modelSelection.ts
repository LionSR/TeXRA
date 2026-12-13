// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  API_KEY_PROVIDER_IDS,
  providerDisplayName,
  resolveModelSource,
} from '@texra-ai/llm';
import {
  enableableModels,
  getEnabledModels,
  getHelperModelName,
  readModelOptions,
} from '@texra-ai/worldline/host';
import type {
  ModelSelectionGroup,
  ModelSelectionItem,
} from '@texra/shared/settingsView/settingsViewMessages';
import {
  isExpensiveModel,
  isFastFirstResponseModel,
  modelOptionsFrom,
} from '@texra/model/modelOptions';
import type { SettingsStores } from '@texra-ai/worldline/plugins';

import { SettingsRequestFailed } from './settingsHostBindings';

/**
 * Every model a person can switch on, with the selection read once: which
 * are enabled, and the one that cannot be switched off. The catalog the
 * Models tab and the terminal's `texra models enabled` and `/models` both
 * list; it reads no credential.
 */
export const enableableModelRows = Effect.fn('enableableModelRows')(function* (
  stores: Pick<SettingsStores, 'config' | 'globalState'>,
) {
  /** The enabled models, in stored order. */
  const enabled = yield* getEnabledModels(stores);
  const enabledSet = new Set(enabled);
  const rows = enableableModels().map((config) => {
    const isEnabled = enabledSet.has(config.ref);
    const provider = resolveModelSource(config);
    return {
      ref: config.ref,
      label: config.label,
      // Catalogue placement is a stable registry fact, not the route a
      // request takes, which may change with credentials.
      provider,
      /** The provider's name as a person reads it. */
      providerLabel: providerDisplayName(provider),
      deprecated: config.deprecated ?? false,
      enabled: isEnabled,
      // The harness refuses to switch off the last enabled model.
      locked: isEnabled && enabledSet.size === 1,
    };
  });
  return { enabled, rows };
});

/** One row of {@link enableableModelRows}. */
export type EnableableModelRow = Effect.Success<
  ReturnType<typeof enableableModelRows>
>['rows'][number];

/**
 * The Models tab's full selection payload as its outbound message. `stores`
 * are the three setting slots this tab answers for: `globalState` holds the
 * persisted picker state (enabled models, helper model, reasoning levels),
 * and all three are what the availability read resolves the routing
 * switches against, so the rows show the values a run will honor. The
 * process `Secrets` and its subscription accounts hold the credentials
 * behind each option's availability.
 */
export const buildModelSelectionPage = Effect.fn('buildModelSelectionPage')(
  function* (stores: SettingsStores) {
    // Each row judged once by the computation every picker reads
    // (`readModelOptions`). Each one's source is an API-key provider, so it
    // lands in a provider group below; the catalogue test in
    // `ComputeModelOptions.vitest.ts` fails an llm-zoo bump that breaks this.
    const { rows: catalog } = yield* enableableModelRows(stores);
    const options = yield* readModelOptions(
      stores,
      catalog.map((row) => row.ref),
    );
    const rows = modelOptionsFrom(options);

    const unsorted: {
      readonly provider: string;
      readonly deprecated: boolean;
      readonly item: ModelSelectionItem;
    }[] = [];
    /** The current fast-first-response models (price-based), by name. */
    const leading = new Set<string>();
    for (const [index, decided] of options.entries()) {
      const option = rows[index];
      const row = catalog[index];
      if (!option || !row || !('config' in decided)) continue;
      const name = decided.model;
      const config = decided.published;

      const { deprecated } = row;
      const item: ModelSelectionItem = {
        name,
        label: option.label,
        routeLabel: option.routeLabel,
        enabled: row.enabled,
        locked: row.locked,
        contextWindow: option.context,
        cost: option.cost,
        isExpensive: isExpensiveModel(config.outputPrice),
        availability: option.availability,
        usageRoute: option.usageRoute,
      };

      if (!deprecated && isFastFirstResponseModel(config.inputPrice))
        leading.add(name);
      unsorted.push({ provider: row.provider, deprecated, item });
    }

    // Name order, except that a current fast-first-response model leads its
    // provider's list; the Models tab groups by provider in this order.
    const placed = unsorted.toSorted(
      ({ item: a }, { item: b }) =>
        Number(leading.has(b.name)) - Number(leading.has(a.name)) ||
        a.name.localeCompare(b.name),
    );
    const helperModel = yield* getHelperModelName(stores);
    // TeXRA's catalog names a default, so none is a broken catalog, said
    // instead of shown as an empty select.
    if (helperModel === undefined)
      return yield* new SettingsRequestFailed({
        message: 'The settings catalog names no default helper model.',
      });
    const byProvider = Map.groupBy(placed, (row) => row.provider);
    const groups = API_KEY_PROVIDER_IDS.flatMap(
      (provider): ModelSelectionGroup[] => {
        const inSource = byProvider.get(provider);
        if (!inSource) return [];
        return [
          {
            provider,
            label: providerDisplayName(provider),
            current: inSource
              .filter((row) => !row.deprecated)
              .map((row) => row.item),
            deprecated: inSource
              .filter((row) => row.deprecated)
              .map((row) => row.item),
          },
        ];
      },
    );
    const items = placed.map((row) => row.item);
    const enabled = items.filter((item) => item.enabled);
    // The helper model runs whether or not it is enabled; keep it a choice
    // so the select is never blank.
    const helper = enabled.some((item) => item.name === helperModel)
      ? undefined
      : (items.find((item) => item.name === helperModel) ?? {
          name: helperModel,
          label: helperModel,
        });
    const helperChoices = [...(helper ? [helper] : []), ...enabled].map(
      ({ name, label }) => ({ name, label }),
    );
    return { groups, helperChoices, helperModel };
  },
);
