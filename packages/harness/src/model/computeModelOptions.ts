import {
  Array as Arr,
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
  providerDisplayName,
  type ReasoningEffort,
  type ReasoningRequest,
  resolveModelSource,
  routeConfig,
  routedApiKeyProvider,
  type RouteFacts,
  selectModel,
} from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { RouteUnavailable } from '@common/errors/agentErrors';
import { type AppSignals, subscribeAppSignal } from '@platform/appSignals';
import { AppState } from '@platform/interfaces';
import { readSubscriptionStatus, Secrets } from '@platform/secrets';
import type { SessionPlanRoute } from '@shared/model/subscriptionAuth';
import { Settings, StateWriteFailed } from '@shared/config/settings';
import type { SettingsStores } from '@shared/config/settings';
import {
  MODEL_AVAILABILITY_STATUS,
  type ModelAvailabilityKind,
  type DeclinableUsageRoute,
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
  'missing-key': ({ model, source }) =>
    `Model "${model}" requires your ${providerDisplayName(source)} API key. Provide it to continue.`,
  'key-unreadable': ({ model, source }) =>
    `Model "${model}" needs your ${providerDisplayName(source)} API key, which could not be read from secret storage. Check that the store is unlocked and readable, then retry.`,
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

/** A provider's key as read: usable, absent, or a store that could not be
 *  read, which is not an absent key. */
type KeyStatus = boolean | 'unreadable';

/** What stage 1 decided for one model, which stage 2 gives its verdict. */
interface RoutedModel {
  /** The registry config as published: the row's hint describes the model. */
  readonly rawConfig: ModelConfig;
  /** The effort, thinking and mode the model string asks for. */
  readonly request: ReasoningRequest;
  readonly route: ModelRoute;
}

/**
 * Stage 1's decisions, keyed by model. A visible model absent from the map is
 * one the registry does not describe; nothing else is missing from it.
 */
type RoutedModels = ReadonlyMap<string, RoutedModel>;

const billsChatgpt = ({ route }: RoutedModel) =>
  route.kind === 'session' && route.plan === 'chatgpt-subscription';

/**
 * Stage 1: decide every model's route once, and keep the decision, so
 * stages 2 and 3 finish these decisions rather than re-deciding over inputs that
 * may have moved while the key read was in flight.
 */
function routeModels(
  models: readonly string[],
  facts: RouteFacts,
): RoutedModels {
  const routed = new Map<string, RoutedModel>();
  for (const model of models) {
    if (routed.has(model)) continue;
    const selected = selectModel(model);
    if (!selected) continue;
    const rawConfig = selected.config;
    routed.set(model, {
      rawConfig,
      request: selected.request,
      route: decideModelRoute(rawConfig, {
        ...facts,
        mode: selected.request.mode,
      }),
    });
  }
  return routed;
}

/** One routed model with its verdict and the config that route serves. */
interface DecidedModel {
  readonly decision: RoutedModel & { readonly config: ModelConfig };
  readonly verdict: ModelAvailabilityStatus;
}

/**
 * Stage 2: check each required key or account status once. A preference chooses
 * the billing route even when the session is missing. Only a signed-in
 * ChatGPT account can narrow the bundled catalog.
 */
const decideVerdicts = Effect.fn('decideVerdicts')(function* (
  routed: RoutedModels,
  kimiCodeKey: boolean,
) {
  const providers = new Set<ApiKeyProviderId>();
  const plans = new Set<SessionPlanRoute>();
  for (const { route } of routed.values()) {
    if (route.kind === 'api-key') providers.add(route.provider);
    if (route.kind === 'session') plans.add(route.plan);
  }

  const secrets = yield* Secrets;
  const accounts = yield* SubscriptionAccounts;
  // The settings read already checked Kimi Code to decide its route.
  const keyStatus = (provider: ApiKeyProviderId) =>
    provider === 'kimiCode'
      ? Effect.succeed(kimiCodeKey)
      : hasUsableApiKey(secrets, provider).pipe(
          Effect.catchTag('SecretsFailed', (failure) =>
            Effect.logWarning(
              `Failed to read ${providerDisplayName(provider)} API key status.`,
            ).pipe(
              Effect.annotateLogs({ data: failure.cause }),
              Effect.as<KeyStatus>('unreadable'),
            ),
          ),
        );
  const [keys, sessions] = yield* Effect.all(
    [
      Effect.forEach(
        providers,
        (provider) =>
          Effect.map(
            keyStatus(provider),
            (status) => [provider, status] as const,
          ),
        { concurrency: 'unbounded' },
      ),
      Effect.forEach(plans, (plan) =>
        Effect.map(
          readSubscriptionStatus(accounts, plan),
          // Usable when its active account is signed in.
          (status) =>
            [plan, status && status.active?.signedIn === true] as const,
        ),
      ),
    ],
    { concurrency: 'unbounded' },
  );

  const keyStatuses = new Map(keys);
  const signedIn = new Map(sessions);
  const catalog = signedIn.get('chatgpt-subscription')
    ? yield* accounts.chatgptModels.pipe(
        Effect.mapError((error) =>
          RouteUnavailable.ofSession('chatgpt-subscription', error),
        ),
      )
    : undefined;
  const accountModels =
    catalog && new Map(catalog.map(({ slug, label }) => [slug, label]));

  const decided = new Map<string, DecidedModel>();
  for (const [model, selected] of routed) {
    const { rawConfig, request } = selected;
    const checkingPlan = accountModels !== undefined && billsChatgpt(selected);
    const label = checkingPlan
      ? accountModels.get(codexBackendModelId(rawConfig))
      : undefined;
    const route: ModelRoute =
      checkingPlan && label === undefined
        ? {
            kind: 'unserved',
            reason: 'is not listed for the signed-in ChatGPT account',
          }
        : selected.route;
    const config = routeConfig(rawConfig, route);
    let verdict: ModelAvailabilityStatus;
    switch (route.kind) {
      case 'session': {
        const status = signedIn.get(route.plan);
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
        const status = keyStatuses.get(route.provider);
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
    decided.set(model, {
      decision: {
        rawConfig,
        request,
        route,
        config: label === undefined ? config : { ...config, label },
      },
      verdict,
    });
  }
  return decided;
});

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
 * Notifies a host on subscription and when the enabled models may have
 * changed. A picker showing reasoning levels follows those writes too.
 * Re-read the view on each notification. A store without a change feed
 * emits only on subscription.
 */
export function modelPickerChanges(
  fields: 'enabled' | 'enabled-and-reasoning',
): Stream.Stream<void, never, AppState> {
  const keys =
    fields === 'enabled'
      ? [MODEL_SELECTION_KEY.key]
      : [MODEL_SELECTION_KEY.key, REASONING_LEVELS_KEY.key];
  return Stream.unwrap(Effect.map(AppState, (state) => state.changes(keys)));
}

/**
 * Subscribes now to each change in this process to what routes a model: a
 * provider's API key written (`credentialChanged`), or a changed account,
 * model-access preference or enabled-model write (`modelAccessChanged`).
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
      readonly usageRoute?: DeclinableUsageRoute;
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
 * Stage 3 for one model, pure: the verdict stage 2 decided, and the reason
 * a run would fail with when it cannot run.
 */
function optionOf(
  model: string,
  decided: DecidedModel | undefined,
  reasoningLevels: Readonly<Record<string, ReasoningEffort>>,
): ModelVerdict {
  if (!decided) {
    return {
      model,
      availability: 'unknown-model',
      unavailableReason: unknownModelSentence(model),
    };
  }
  const { decision, verdict } = decided;
  const { route, config } = decision;
  // The source a row is grouped and worded under: the key its route bills.
  const source =
    route.kind === 'api-key' ? route.provider : resolveModelSource(config);
  // The plan the route pays through, when the verdict says it can run.
  const usageRoute: DeclinableUsageRoute | undefined =
    route.kind === 'session' && verdict.kind === 'subscription-access'
      ? route.plan
      : route.kind === 'api-key' && verdict.kind === 'provider-key'
        ? (route.plan ?? undefined)
        : undefined;
  const unavailableReason =
    'reason' in verdict
      ? unservedModelSentence(config, verdict.reason)
      : UNAVAILABLE_REASON_BUILDERS[verdict.kind]?.({ model, source });
  const savedEffort = reasoningLevels[config.ref];
  return {
    model,
    availability: verdict.kind,
    ...(unavailableReason === undefined ? {} : { unavailableReason }),
    ...(usageRoute === undefined ? {} : { usageRoute }),
    published: decision.rawConfig,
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
            request: decision.request,
            saved: savedEffort,
            route,
          }),
  };
}

/**
 * Every visible model's option, in the order they are shown — the one read
 * behind every model picker, run-model check and prospective route. The
 * settings every model shares are read once (the Kimi Code key status among
 * them, a route fact), each model is routed once, then one status is
 * read per other key or session the routes consult; each option is finished
 * purely over them, so the settings pass over every enableable model costs
 * no per-model awaits. An unreadable key or session affects only its own
 * models. Settings failures propagate, as do account catalog authentication
 * failures (`RouteUnavailable`). `models`, when given, is honored
 * verbatim, one option each, in order. The current ChatGPT account supplies
 * the list of models served by its plan. `stores` are the caller's setting slots (a
 * session's `roots`); provider keys and sign-ins come from the process
 * {@link Secrets} service.
 */
export const readModelOptions = Effect.fn('readModelOptions')(function* (
  stores: SettingsStores,
  models?: readonly string[],
) {
  const settings = yield* readModelSettings(stores);
  const visible = models ?? (yield* getEnabledModels(stores));
  const requested = routeModels(visible, settings.route);
  const decided = yield* decideVerdicts(requested, settings.kimiCodeKey);
  // Account discovery narrows the picker. Explicit requests still need a
  // verdict for each model, including those missing from the account.
  return visible.flatMap((model) => {
    const selected = requested.get(model);
    const result = decided.get(model);
    if (
      models === undefined &&
      selected &&
      billsChatgpt(selected) &&
      result?.verdict.kind === 'unserved'
    )
      return [];
    return [optionOf(model, result, settings.reasoningLevels)];
  });
});
