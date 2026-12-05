// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  API_KEY_PROVIDER_IDS,
  type ModelConfig,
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
 * The model sources the Models tab groups its rows under: llm's API-key
 * providers, every provider a user can hold a key for (the Kimi Code
 * subscription included), in that order. A model whose source is outside
 * them never renders as a row, so it is not listed.
 */
const MODEL_SELECTION_SOURCES = new Set<string>(API_KEY_PROVIDER_IDS);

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

    // Resolve availability (personal-key, subscription) once for the
    // models this host shows, via the same shared computation the CLI picker
    // uses (`readModelOptions`). Passing an explicit list keeps the picker's
    // view authoritative and avoids re-deriving availability at render time.
    const configs = new Map<string, ModelConfig>(
      enableableModels()
        // The Models tab groups rows by source, so a config whose resolved
        // source is outside its sources can never render as a row.
        // Listing it anyway would leak it, once enabled, into the helper
        // choices, which do not group.
        .filter((config) =>
          MODEL_SELECTION_SOURCES.has(resolveModelSource(config)),
        )
        .map((config) => [config.ref, config]),
    );
    const candidates = [...configs.keys()];
    const options = yield* readModelOptions(stores, candidates);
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
      const name = decided.model;
      const config = configs.get(name);
      if (!config || !option || !('config' in decided)) continue;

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
