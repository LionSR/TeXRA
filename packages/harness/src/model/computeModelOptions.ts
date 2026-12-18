import {
  Array as Arr,
  Cache,
  Effect,
  Result,
  Schema,
  type Scope,
  Stream,
} from 'effect';

import {
  type ApiKeyProviderId,
  codexBackendModelId,
  decideModelRoute,
  hasUsableApiKey,
  isUnservedModel,
  MODEL_CONFIGS,
  modelConfig,
  type ModelConfig,
  type ModelRoute,
  type PlanRoute,
  providerDisplayName,
  type ReasoningEffort,
  resolveModelSource,
  routeConfig,
  routedApiKeyProvider,
  selectModel,
  type SelectedModel,
} from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { RouteUnavailable } from '@common/errors/agentErrors';
import { type AppSignals, subscribeAppSignal } from '@platform/appSignals';
import { AppState } from '@platform/interfaces';
import { Secrets } from '@platform/secrets';
import { Settings, StateWriteFailed } from '@shared/config/settings';
import type { SettingsStores } from '@shared/config/settings';
import {
  MODEL_AVAILABILITY_STATUS,
  type ModelAvailabilityKind,
} from '@shared/schemas';
import type { StateKey } from '@shared/state/stateSettings';

import { readModelSettings } from './modelSettings';
import {
  REASONING_LEVELS_KEY,
  routeReasoningOf,
  servingBackend,
  type RouteReasoning,
} from './reasoningLevel';

/** A routed model's verdict; its wording reads the route it was decided
 *  over. `unknown-model` is the verdict on a model no route was decided for. */
type ModelAvailabilityStatus =
  | {
      readonly kind: 'retired' | 'unserved';
      /** Why no route serves the model: its route's `reason`. */
      readonly reason: string;
    }
  | { readonly kind: CredentialVerdictKind };

/** The verdicts a route that serves the model gives. */
type CredentialVerdictKind = Exclude<
  ModelAvailabilityKind,
  'unknown-model' | 'retired' | 'unserved'
>;

/**
 * Everything an unavailable-reason builder needs to word its message — all of
 * it data the route ladder already resolved, so no builder reads a host.
 */
interface UnavailableReasonContext {
  readonly model: string;
  /** The model source the route bills, for the missing-key sentence. */
  readonly source: string;
}

/**
 * Per-kind unavailable-reason prose, compiler-checked against
 * {@link MODEL_AVAILABILITY_STATUS}: a kind whose status is
 * `available: false` must have a builder, and an available one must have
 * none, so a kind can't be added to one table (or have its `available` flip)
 * without the other noticing.
 */
const UNAVAILABLE_REASON_BUILDERS: {
  readonly [
    K in CredentialVerdictKind
  ]: (typeof MODEL_AVAILABILITY_STATUS)[K]['available'] extends true
    ? undefined
    : (reasonCtx: UnavailableReasonContext) => string;
} = {
  'provider-key': undefined,
  'subscription-access': undefined,
  'needs-sign-in': ({ model, source }) =>
    `Sign in to your subscription for ${providerDisplayName(source)} models to use "${model}".`,
  'session-unreadable': ({ model, source }) =>
    `Could not read the subscription session for ${providerDisplayName(source)} model "${model}". Check secret storage or sign in again.`,
  'missing-key': ({ source }) => missingKeySentence(source),
  'key-unreadable': ({ source }) => keyUnreadableSentence(source),
};

/** What a model string no registry entry answers to reads as, wherever it
 *  is turned down: a picker row, a launch, a bind or a mid-run switch. */
export const unknownModelSentence = (model: string): string =>
  `Model "${model}" is not recognized.`;

/** What a model no route serves reads as, on its picker row and where its
 *  run's bind or switch turns it down. `reason` is llm's (`unservedReason`). */
export const unservedModelSentence = (
  config: Pick<ModelConfig, 'label'>,
  reason: string,
): string => `${config.label} ${reason}. Choose another model.`;

/** What a model whose route bills a `provider` key that is not set reads
 *  as, on its picker row and where its bind turns it down. */
export const missingKeySentence = (provider: string): string =>
  `Missing API key for ${providerDisplayName(provider)}. Set a provider API key in settings.`;

/** What a model whose `provider` key could not be read reads as, on its
 *  picker row and where its bind turns it down (with the store's `cause`). */
export const keyUnreadableSentence = (
  provider: string,
  cause?: string,
): string =>
  `Could not read the ${providerDisplayName(provider)} API key${cause === undefined ? '.' : `: ${cause}`}`;

/** What a model no API-key route serves reads as, where a bind for its key
 *  turns it down. */
export const noApiKeyProviderSentence = (
  config: Pick<ModelConfig, 'label'>,
): string => `Model "${config.label}" has no direct API-key provider.`;

/** A provider's key as read: usable, absent, or a store that could not be
 *  read, which is not an absent key. */
type KeyStatus = boolean | 'unreadable';

/**
 * The user's picker choices as a delta over the catalog's curated models
 * (`SettingsCatalog.curatedModels`), so a change
 * to the curated defaults reaches every user while a default they turned off
 * stays off and a model they turned on stays on.
 */
const ModelSelectionSchema = Schema.Struct({
  enabledExtras: Schema.Array(Schema.String),
  disabledDefaults: Schema.Array(Schema.String),
});
type ModelSelection = typeof ModelSelectionSchema.Type;

/** The model selection's key. Its absence is the empty delta, read here
 *  rather than by a decoding default, so a corrupt record is reported. */
export const MODEL_SELECTION_KEY = {
  key: 'modelSelection',
  schema: ModelSelectionSchema,
} as const satisfies StateKey<ModelSelection>;

/**
 * Notify a host on subscription and when a picker field it displays may
 * have changed. A store without a change feed emits only on subscription.
 */
export function modelPickerChanges(
  ...fields: readonly ('enabled' | 'reasoning')[]
): Stream.Stream<void, never, AppState> {
  const keys = fields.map((field) =>
    field === 'enabled' ? MODEL_SELECTION_KEY.key : REASONING_LEVELS_KEY.key,
  );
  return Stream.unwrap(Effect.map(AppState, (state) => state.changes(keys)));
}

/**
 * Subscribes now to each change in this process to what routes a model: a
 * provider's API key written (`credentialChanged`), or a changed account
 * or model-access preference (`modelAccessChanged`).
 * Token rotation alone changes none of them. A caller that loads before
 * reading the stream misses no notification.
 */
export const subscribeModelAccessChanges: Effect.Effect<
  Stream.Stream<void>,
  never,
  AppSignals | Scope.Scope
> = Effect.gen(function* () {
  const credentials = yield* subscribeAppSignal('credentialChanged');
  const access = yield* subscribeAppSignal('modelAccessChanged');
  return Stream.merge(
    Stream.filter(
      credentials,
      ({ key }) => routedApiKeyProvider(key) !== undefined,
    ),
    access,
  ).pipe(Stream.as(undefined));
});

const EMPTY_MODEL_SELECTION: ModelSelection = {
  enabledExtras: [],
  disabledDefaults: [],
};

/**
 * An unreadable stored selection reads as the empty delta — the defaults —
 * after this warning, and is not rewritten: the next picker toggle
 * re-encodes a valid delta from the list shown.
 */
const reportInvalid = (invalid: string | undefined) =>
  invalid === undefined
    ? Effect.void
    : Effect.logWarning(
        `Invalid stored ${MODEL_SELECTION_KEY.key}; showing the default models.`,
      ).pipe(Effect.annotateLogs({ data: invalid }));

/** A registry model this build serves no run on (`isUnservedModel`). */
function isUnservedModelId(model: string): boolean {
  const config = modelConfig(model);
  return config !== undefined && isUnservedModel(config);
}

/**
 * The registry models a person can switch on, which is every one a run can be
 * served on ({@link setModelEnabled} refuses the rest): the rows the Models
 * tab, `texra models enabled` and `/models` list. A surface names a row's
 * provider with `resolveModelSource`.
 */
export function enableableModels(): readonly ModelConfig[] {
  return Object.values(MODEL_CONFIGS).filter(
    (config) => !isUnservedModel(config),
  );
}

/**
 * Unserved models drop out here, so no startup pass sweeps persisted state.
 * An explicitly enabled default is also kept in `enabledExtras`, so it stays
 * on if the curated defaults later drop it; the set de-duplicates it.
 */
function enabledModelsOf(
  curated: readonly string[],
  selection: ModelSelection,
): readonly string[] {
  const disabled = new Set(selection.disabledDefaults);
  return [
    ...new Set([
      ...curated.filter((model) => !disabled.has(model)),
      ...selection.enabledExtras,
    ]),
  ].filter((model) => !isUnservedModelId(model));
}

/**
 * When every enabled extra is unserved and every default is off, the picker
 * would be empty with no way back out from the UI; it shows the defaults.
 */
function enabledOrDefaults(
  curated: readonly string[],
  selection: ModelSelection,
): readonly string[] {
  const enabled = enabledModelsOf(curated, selection);
  return enabled.length > 0 ? enabled : curated;
}

/** The stored selection, with an unreadable one reported and read as none. */
const readSelection = (stores: Pick<SettingsStores, 'globalState'>) =>
  Settings.stored(stores.globalState, MODEL_SELECTION_KEY).pipe(
    Effect.map((selection) => selection ?? EMPTY_MODEL_SELECTION),
    Effect.catchTag('StateValueInvalid', (invalid) =>
      Effect.as(reportInvalid(invalid.message), EMPTY_MODEL_SELECTION),
    ),
  );

/**
 * The models a person has switched on: the list the Models tab and
 * `texra models enabled` edit — the single reader of
 * `MODEL_SELECTION_KEY` for every host. The picker also checks which of
 * these models the signed-in account serves.
 */
export const getEnabledModels = Effect.fn('getEnabledModels')(function* (
  stores: Pick<SettingsStores, 'config' | 'globalState'>,
) {
  return enabledOrDefaults(
    stores.config.catalog.curatedModels,
    yield* readSelection(stores),
  );
});

/**
 * Enable or disable one model — the only writer of
 * `MODEL_SELECTION_KEY`.
 *
 * Two invariants: at least one model stays enabled, and an unserved model is
 * never enabled. Either violation fails with `StateWriteFailed`.
 */
export function setModelEnabled(input: {
  readonly model: string;
  readonly enabled: boolean;
  readonly stores: Pick<SettingsStores, 'config' | 'globalState'>;
}) {
  const curated = input.stores.config.catalog.curatedModels;
  // Rejections are typed failures, never throws, so a UI can surface them.
  const refuse = (message: string) =>
    new StateWriteFailed({ key: MODEL_SELECTION_KEY.key, message });
  if (input.enabled && isUnservedModelId(input.model)) {
    return Effect.fail(
      refuse(
        `Model "${input.model}" is not available for runs and cannot be enabled.`,
      ),
    );
  }
  let invalid: string | undefined;
  // Edit the list the picker shows — including the all-defaults fallback — and
  // re-encode the delta from it, so a write never acts on a hidden state. An
  // explicit enable is recorded in `enabledExtras` even for a default, so it
  // survives the model later leaving the curated defaults. A helper model
  // disabled here is not rewritten: `getHelperModelName` checks it at read.
  return Settings.modifyState(
    input.stores.globalState,
    MODEL_SELECTION_KEY,
    (stored) => {
      invalid = Result.isFailure(stored) ? stored.failure.message : undefined;
      const selection = Result.getOrUndefined(stored) ?? EMPTY_MODEL_SELECTION;
      const others = enabledOrDefaults(curated, selection).filter(
        (model) => model !== input.model,
      );
      const toggled = input.enabled ? [...others, input.model] : others;
      const next: ModelSelection = {
        enabledExtras: [
          ...new Set([
            ...selection.enabledExtras.filter((model) =>
              toggled.includes(model),
            ),
            ...(input.enabled ? [input.model] : []),
          ]),
        ],
        disabledDefaults: Arr.difference(curated, toggled),
      };
      const enabled = enabledModelsOf(curated, next);
      return enabled.length > 0
        ? Result.succeed([enabled, next] as const)
        : Result.fail(
            refuse(
              'At least one model must stay enabled. Enable another model before disabling this one.',
            ),
          );
    },
  ).pipe(Effect.ensuring(Effect.suspend(() => reportInvalid(invalid))));
}

/**
 * One visible model's verdict: whether it can run now, and what the route
 * that decided it means for the next request. The registry does not
 * describe an `unknown-model`. Each host words a row from it (the app's
 * `modelOptionsFrom`).
 */
export type ModelVerdict =
  | {
      readonly model: string;
      readonly availability: 'unknown-model';
      readonly unavailableReason: string;
      readonly usageRoute?: undefined;
    }
  | {
      readonly model: string;
      readonly availability: ModelAvailabilityKind;
      /** Why it cannot run now, worded as a run would fail; absent when it can. */
      readonly unavailableReason?: string;
      /** The plan paying for a runnable model, absent for unavailable models and direct keys. */
      readonly usageRoute?: PlanRoute;
      /** The registry config as published: what the model is. */
      readonly published: ModelConfig;
      /** The config it runs with on its route. */
      readonly config: ModelConfig;
      /** The key its route bills, or the model's own source. */
      readonly source: string;
      /** The user's saved reasoning effort for it. */
      readonly savedEffort: ReasoningEffort | undefined;
      /**
       * What a run on the route sends for reasoning; absent when the model
       * does not reason there, or no backend serves the route (a model
       * with no route, whose row is unavailable).
       */
      readonly reasoning: RouteReasoning | undefined;
    };

/**
 * Read the facts for one model selection or refresh. The picker, the setup
 * providers and explicit candidates in that decision share each credential
 * and the account catalog. A later refresh starts a new read.
 *
 * `enabled` follows the picker order and the signed-in ChatGPT catalog.
 * `named` returns one verdict per name, including those the account cannot
 * serve. `plans` lists the plans in use for these decisions. A provider
 * failure affects only its models. A catalog failure reaches the caller.
 */
export const modelOptionsFor = Effect.fn('modelOptionsFor')(function* (
  stores: SettingsStores,
) {
  const settings = yield* readModelSettings(stores);
  const secrets = yield* Secrets;
  const accounts = yield* SubscriptionAccounts;
  const keyStatus = yield* Cache.make({
    capacity: Infinity,
    // The settings read already checked Kimi Code to decide its route.
    lookup: (provider: ApiKeyProviderId) =>
      provider === 'kimiCode'
        ? Effect.succeed(settings.kimiCodeKey)
        : hasUsableApiKey(secrets, provider).pipe(
            Effect.catchTag('SecretsFailed', (failure) =>
              Effect.logWarning(
                `Failed to read ${providerDisplayName(provider)} API key status.`,
              ).pipe(
                Effect.annotateLogs({ data: failure.cause }),
                Effect.as<KeyStatus>('unreadable'),
              ),
            ),
          ),
  });
  const catalog = yield* Effect.cached(
    accounts.chatgptModels.pipe(
      Effect.map(
        (models) =>
          models && new Map(models.map(({ slug, label }) => [slug, label])),
      ),
      Effect.mapError((error) =>
        RouteUnavailable.ofSession('chatgpt-subscription', error),
      ),
    ),
  );
  // Overlapping lists can ask for the same model while the first caller
  // is reading its key. Record the route before yielding, then replace it
  // with the verdict as soon as the required credentials are available.
  type Choice = ModelVerdict | { selected: SelectedModel; route: ModelRoute };
  const options = new Map<string, Choice>();
  const choiceOf = (model: string): Choice => {
    const known = options.get(model);
    if (known) return known;
    const selected = selectModel(model);
    const entry: Choice = selected
      ? {
          selected,
          route: decideModelRoute(selected.config, {
            ...settings.route,
            mode: selected.request.mode,
          }),
        }
      : {
          model,
          availability: 'unknown-model',
          unavailableReason: unknownModelSentence(model),
        };
    options.set(model, entry);
    return entry;
  };
  const unlisted = new Set<string>();
  const resolve = Effect.fnUntraced(function* (visible: readonly string[]) {
    const providers = new Set<ApiKeyProviderId>();
    let needsCatalog = false;
    for (const model of visible) {
      const entry = choiceOf(model);
      if ('availability' in entry) continue;
      const { route } = entry;
      if (route.kind === 'api-key') providers.add(route.provider);
      if (route.kind === 'session' && route.plan === 'chatgpt-subscription')
        needsCatalog = settings.signedIn[route.plan] === true;
    }
    const keys = new Map(
      yield* Effect.forEach(
        providers,
        (provider) =>
          Effect.map(
            Cache.get(keyStatus, provider),
            (status) => [provider, status] as const,
          ),
        { concurrency: 'unbounded' },
      ),
    );
    const labels = needsCatalog ? yield* catalog : undefined;
    return visible.map((model): ModelVerdict => {
      const entry = choiceOf(model);
      if ('availability' in entry) return entry;
      const { config: rawConfig, request } = entry.selected;
      let route: ModelRoute = entry.route;
      let label: string | undefined;
      if (
        labels &&
        route.kind === 'session' &&
        route.plan === 'chatgpt-subscription'
      ) {
        label = labels.get(codexBackendModelId(rawConfig));
        if (label === undefined) {
          if (!rawConfig.retired) unlisted.add(model);
          route = {
            kind: 'unserved',
            reason: 'is not listed for the signed-in ChatGPT account',
          };
        }
      }
      const routedConfig = routeConfig(rawConfig, route);
      const config =
        label === undefined ? routedConfig : { ...routedConfig, label };
      let verdict: ModelAvailabilityStatus;
      switch (route.kind) {
        case 'session': {
          const status = settings.signedIn[route.plan];
          verdict = {
            kind:
              status === undefined
                ? 'session-unreadable'
                : status
                  ? 'subscription-access'
                  : 'needs-sign-in',
          };
          break;
        }
        case 'no-api-key':
          verdict = { kind: 'missing-key' };
          break;
        case 'unserved':
          verdict = {
            kind: rawConfig.retired === true ? 'retired' : 'unserved',
            reason: route.reason,
          };
          break;
        case 'api-key': {
          const status = keys.get(route.provider);
          verdict = {
            kind:
              status === 'unreadable'
                ? 'key-unreadable'
                : status
                  ? 'provider-key'
                  : 'missing-key',
          };
          break;
        }
      }

      const source =
        route.kind === 'api-key' ? route.provider : resolveModelSource(config);
      // The plan the route pays through, when the verdict says it can run.
      const usageRoute: PlanRoute | undefined =
        route.kind === 'session' && verdict.kind === 'subscription-access'
          ? route.plan
          : route.kind === 'api-key' && verdict.kind === 'provider-key'
            ? (route.plan ?? undefined)
            : undefined;
      const unavailableReason =
        'reason' in verdict
          ? unservedModelSentence(config, verdict.reason)
          : UNAVAILABLE_REASON_BUILDERS[verdict.kind]?.({ model, source });
      const savedEffort = settings.reasoningLevels[config.ref];
      const option: ModelVerdict = {
        model,
        availability: verdict.kind,
        ...(unavailableReason === undefined ? {} : { unavailableReason }),
        ...(usageRoute === undefined ? {} : { usageRoute }),
        published: rawConfig,
        config,
        source,
        savedEffort,
        // The bind's own decision over the bind's inputs (`binding.ts`
        // `reasoningOf`): the routed config, the model string's request, the
        // saved level and the route. A model no backend serves has none to show.
        reasoning:
          servingBackend(config) === undefined
            ? undefined
            : routeReasoningOf({
                config,
                request,
                saved: savedEffort,
                route,
              }),
      };
      options.set(model, option);
      return option;
    });
  });
  const enabled = yield* Effect.cached(
    getEnabledModels(stores).pipe(
      Effect.flatMap(resolve),
      Effect.map((choices) =>
        choices.filter(({ model }) => !unlisted.has(model)),
      ),
    ),
  );
  return { enabled, named: resolve, plans: settings.route.plans };
});
