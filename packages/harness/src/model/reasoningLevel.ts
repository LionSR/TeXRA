import { Effect, Result, Schema } from 'effect';
import {
  decodingDefault,
  MODEL_PROVIDERS,
  type ModelBackend,
} from '@shared/schemas';

import {
  type BackendProviderId,
  chooseReasoning,
  type ModelConfig,
  type ModelRoute,
  type ReasoningChoice,
  type ReasoningChoiceError,
  ReasoningEffort,
  ReasoningEffortSchema,
  type ReasoningRequest,
  reasoningOnRoute,
} from '@texra-ai/llm';
import {
  Settings,
  type StateStore,
  type StateWriteFailed,
} from '@shared/config/settings';
import type { StateKey } from '@shared/state/stateSettings';
import { type AppSignals, emitAppSignal } from '@platform/appSignals';

/**
 * The user's saved reasoning effort per model reference. Its entries stay
 * unparsed in the record so a write keeps every entry, readable or not.
 */
export const REASONING_LEVELS_KEY = {
  key: 'reasoningLevels',
  schema: decodingDefault(Schema.Record(Schema.String, Schema.Unknown), {}),
} as const satisfies StateKey<Readonly<Record<string, unknown>>>;

/**
 * The user's per-model reasoning effort overrides, in llm-zoo's vocabulary,
 * keyed by model reference (`provider/id`).
 *
 * This is the one boundary between the persisted `reasoningLevels`
 * record and the runtime: the stored strings are parsed here, so no caller
 * carries a bare string and an entry that is not an effort is reported rather
 * than quietly disappearing. Reads only; the write path keeps the stored
 * record verbatim so an unreadable entry is never dropped from storage.
 */
export const reasoningEffortOverrides = Effect.fn('reasoningEffortOverrides')(
  function* (state: StateStore) {
    const stored = yield* Settings.state(state, REASONING_LEVELS_KEY);
    const overrides: Record<string, ReasoningEffort> = {};
    for (const [model, value] of Object.entries(stored)) {
      const parsed = Schema.decodeUnknownResult(ReasoningEffortSchema)(value);
      if (Result.isSuccess(parsed)) {
        overrides[model] = parsed.success;
        continue;
      }
      // A stored value outside llm-zoo's vocabulary cannot route a request, so
      // the model falls back to its catalog default; say so rather than
      // dropping the entry silently.
      yield* Effect.logWarning(
        `Stored reasoning level ${JSON.stringify(value)} for model ${model} is not one of llm-zoo's efforts; using the model's default.`,
      ).pipe(Effect.annotateLogs({ data: parsed.failure }));
    }
    return overrides;
  },
);

/**
 * Save one model's reasoning level and announce it, so every window's model
 * rows reload with the level a run now sends.
 */
export const setReasoningLevel = Effect.fn('setReasoningLevel')(function* (
  globalState: StateStore,
  input: { modelName: string; level: ReasoningEffort },
): Effect.fn.Return<void, StateWriteFailed, AppSignals> {
  // One read-modify-write at the store's authority: hosts in separate
  // processes share the record, so a get-then-update would drop a
  // concurrent write. The stored record is carried as written, so every
  // entry goes back to storage, readable or not. A record that is not a
  // record at all is replaced, after a warning that says so.
  const replaced = yield* Settings.modifyState(
    globalState,
    REASONING_LEVELS_KEY,
    (stored) =>
      Result.succeed([
        Result.isFailure(stored) ? stored.failure : undefined,
        { ...Result.getOrUndefined(stored), [input.modelName]: input.level },
      ] as const),
  );
  if (replaced !== undefined)
    yield* Effect.logWarning(
      `${replaced.message} Saving the reasoning level of ${input.modelName} replaced it.`,
    );
  yield* emitAppSignal('modelAccessChanged', undefined);
});

type AssertNever<T extends never> = T;
/** Every plugin that names a protocol is a stored backend. */
type _EveryBackendProviderIsStored = AssertNever<
  Exclude<BackendProviderId, ModelBackend>
>;

/** Whether a provider id names a stored backend other than the validation model. */
const isProviderBackend = Schema.is(Schema.Literals(MODEL_PROVIDERS));

/**
 * The backend a fresh run serves `config` from off the validation model: the
 * model's own provider, whatever credential its route bills.
 */
export function servingBackend(
  config: Pick<ModelConfig, 'provider'>,
): Exclude<ModelBackend, 'validation'> | undefined {
  return isProviderBackend(config.provider) ? config.provider : undefined;
}

/**
 * A run's route: llm's decision, or the canned validation model, which
 * carries every control the model has and so names no llm route.
 */
export type RunRoute = ModelRoute | { readonly kind: 'validation' };

const llmRoute = (route: RunRoute) =>
  route.kind === 'validation' ? undefined : route;

/**
 * The run's reasoning decision: the model string's own request, else the
 * user's saved level for the model, else the default, for the reasoning the
 * route can control (`chooseReasoning`'s route rules). A level the model
 * lacks is substituted (the choice's `note` says so); a request the route
 * cannot carry is the failure.
 */
export function decideReasoning(
  config: ModelConfig,
  request: ReasoningRequest,
  userEffort: ReasoningEffort | undefined,
  route: RunRoute,
): Result.Result<ReasoningChoice, ReasoningChoiceError> {
  return chooseReasoning(config, request, {
    userEffort,
    route: llmRoute(route),
  });
}

/** What a run sends for reasoning, or why its bind refuses the request. */
export type SentReasoning =
  | {
      /** The effort sent: `none` with thinking off, absent when the model thinks without levels. */
      readonly effort: ReasoningEffort | undefined;
      /** Why it is not the level asked for, when the policy substituted one. */
      readonly note?: string;
    }
  | { readonly refused: string };

/**
 * A model's reasoning on its decided route, as data: what the bind's own
 * policy ({@link decideReasoning}, over the inputs the bind gives it) sends,
 * so no surface words a level a run does not send.
 */
export interface RouteReasoning {
  /** The levels a run on the route can carry: those a saved level may take. */
  readonly efforts: readonly ReasoningEffort[];
  /** What a run sends under the user's saved level. */
  readonly sent: SentReasoning;
  /** What a run sends with no saved level: the route's default. */
  readonly fallback: SentReasoning;
}

/**
 * The reasoning a run on `route` gives `config` (the config the bind decides
 * over) under the saved level, or undefined when the model does not reason
 * there and nothing is refused.
 */
export function routeReasoningOf(input: {
  readonly config: ModelConfig;
  readonly request: ReasoningRequest;
  readonly saved: ReasoningEffort | undefined;
  readonly route: RunRoute;
}): RouteReasoning | undefined {
  const { config, request, saved, route } = input;
  const { acceptedEfforts: efforts, wireEffort } = reasoningOnRoute(
    config,
    llmRoute(route),
  );
  // One decision as what it sends: the wire's own effort for it.
  const sentOf = (
    decided: Result.Result<ReasoningChoice, ReasoningChoiceError>,
  ): SentReasoning => {
    if (Result.isFailure(decided)) return { refused: decided.failure.message };
    const { note } = decided.success;
    const sent = wireEffort(decided.success) ?? undefined;
    return note === undefined ? { effort: sent } : { effort: sent, note };
  };
  const chosen = decideReasoning(config, request, saved, route);
  const sent = sentOf(chosen);
  const fallback =
    saved === undefined
      ? sent
      : sentOf(decideReasoning(config, request, undefined, route));
  // The model does not reason on the route: no level, and no thinking.
  if (
    efforts.length === 0 &&
    Result.isSuccess(chosen) &&
    !chosen.success.thinking
  ) {
    return undefined;
  }
  return { efforts, sent, fallback };
}
