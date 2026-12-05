// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  API_KEY_PROVIDER_IDS,
  providerDisplayName,
  resolveModelSource,
} from '@texra-ai/llm';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import {
  enableableModels,
  getEnabledModels,
  getHelperModelName,
  readModelOptions,
} from '@texra-ai/worldline/host';
import type {
  ModelSelectionGroup,
  ModelSelectionItem,
  ModelSelectionPage,
} from '@texra/shared/settingsView/settingsViewMessages';
import {
  isExpensiveModel,
  isFastFirstResponseModel,
  modelOptionsFrom,
} from '@texra/model/modelOptions';
import type { Secrets, SettingsStores } from '@texra-ai/worldline/plugins';

import { SettingsRequestFailed } from './settingsHostBindings';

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
  function* (
    stores: SettingsStores,
  ): Effect.fn.Return<
    ModelSelectionPage,
    Error,
    Secrets | SubscriptionAccounts
  > {
    const enabledSet = new Set(yield* getEnabledModels(stores));

    // Every model a person can switch on, the list `texra models enabled`
    // prints too, each judged once by the computation every picker reads
    // (`readModelOptions`). Each one's source is an API-key provider, so it
    // lands in a provider group below; the catalogue test in
    // `ComputeModelOptions.vitest.ts` fails an llm-zoo bump that breaks this.
    const options = yield* readModelOptions(
      stores,
      enableableModels().map((config) => config.ref),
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
      if (!option || !('config' in decided)) continue;
      const name = decided.model;
      const config = decided.published;

      const deprecated = config.deprecated ?? false;
      const item: ModelSelectionItem = {
        name,
        label: option.label,
        routeLabel: option.routeLabel,
        enabled: enabledSet.has(name),
        // The harness refuses to switch off the last enabled model.
        locked: enabledSet.size === 1 && enabledSet.has(name),
        contextWindow: option.context,
        cost: option.cost,
        isExpensive: isExpensiveModel(config.outputPrice),
        availability: option.availability,
        usageRoute: option.usageRoute,
      };

      if (!deprecated && isFastFirstResponseModel(config.inputPrice))
        leading.add(name);
      unsorted.push({
        // Catalogue placement is a stable registry fact. `option.provider`
        // describes the effective request route and may change with credentials.
        provider: resolveModelSource(config),
        deprecated,
        item,
      });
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
