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
} from '@texra/shared/model/modelPicker';
import { modelOptionsFrom } from '@texra/model/modelOptions';
import type { Secrets, SettingsStores } from '@texra-ai/worldline/plugins';

import { SettingsRequestFailed } from './settingsHostBindings';

/**
 * The model sources the Models tab groups its rows under, in display order:
 * llm's API-key providers, every provider a user can hold a key for (the Kimi
 * Code subscription included). A model whose source is outside this list
 * never renders as a row, so it is not listed.
 */
const MODEL_SOURCE_ORDER: readonly string[] = API_KEY_PROVIDER_IDS;
/** Membership form of {@link MODEL_SOURCE_ORDER}. */
const MODEL_SELECTION_SOURCES = new Set<string>(MODEL_SOURCE_ORDER);

/** A row with the catalog facts that place it in a group. */
interface PlacedItem {
  readonly provider: string;
  readonly deprecated: boolean;
  readonly item: ModelSelectionItem;
}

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
    const placed = yield* buildSelectionItems(stores);
    const helperModel = yield* getHelperModelName(stores);
    // TeXRA's catalog names a default, so none is a broken catalog, said
    // instead of shown as an empty select.
    if (helperModel === undefined)
      return yield* new SettingsRequestFailed({
        message: 'The settings catalog names no default helper model.',
      });
    const byProvider = Map.groupBy(placed, (row) => row.provider);
    const groups = MODEL_SOURCE_ORDER.flatMap(
      (provider): ModelSelectionGroup[] => {
        const rows = byProvider.get(provider);
        if (!rows) return [];
        return [
          {
            provider,
            label: providerDisplayName(provider),
            current: rows
              .filter((row) => !row.deprecated)
              .map((row) => row.item),
            deprecated: rows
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

const buildSelectionItems = Effect.fn('buildModelSelectionItems')(function* (
  stores: SettingsStores,
): Effect.fn.Return<PlacedItem[], Error, Secrets | SubscriptionAccounts> {
  const enabledSet = new Set(yield* getEnabledModels(stores));

  // Resolve availability (personal-key, subscription) once for the
  // models this host shows, via the same shared computation the CLI picker
  // uses (`readModelOptions`). Passing an explicit list keeps the picker's
  // view authoritative and avoids re-deriving availability at render time.
  const configs = new Map<string, ModelConfig>(
    enableableModels()
      // The Models tab groups rows by `MODEL_SOURCE_ORDER`, so a config whose
      // resolved source is outside that order can never render as a row.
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

  const items: PlacedItem[] = [];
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
    items.push({
      // Catalogue placement is a stable registry fact. `option.provider`
      // describes the effective request route and may change with credentials.
      provider: resolveModelSource(config),
      deprecated,
      item,
    });
  }

  // Name order, except that a current fast-first-response model leads its
  // provider's list; the Models tab groups by provider in this order.
  return items.toSorted(
    ({ item: a }, { item: b }) =>
      Number(leading.has(b.name)) - Number(leading.has(a.name)) ||
      a.name.localeCompare(b.name),
  );
});
