/**
 * The one reasoning policy: what a request asks a model for, given the
 * model's documented reasoning controls and what the caller selected.
 *
 * llm-zoo records what each model accepts (`ModelConfig.reasoning`); this
 * module decides what to send. Every route goes through it, so the default,
 * the handling of a level a model lacks, and the report of what was changed
 * are the same everywhere.
 */
import { Array as Arr, Order, Result, Schema } from 'effect';
import {
  formatModelRef,
  EFFORT_SCALE,
  ModelProvider,
  ReasoningEffort,
  type ModelConfig,
  type ModelSelection,
  type ReasoningMode,
} from 'llm-zoo';

import type { ModelRoute } from './modelRoute.js';
import type { SelectedModel } from './modelSelection.js';

/** The effort used when neither the caller nor the user names one. */
const DEFAULT_EFFORT = ReasoningEffort.MEDIUM;

/**
 * The reasoning controls a request can state for `config`: the model's own,
 * but MiniMax's models without levels think only when a request names an
 * effort, so they take `high` as their one level.
 */
function controlsOf(
  config: Pick<ModelConfig, 'provider' | 'reasoning'>,
): ModelConfig['reasoning'] {
  const { reasoning } = config;
  return config.provider === ModelProvider.MINIMAX &&
    reasoning?.efforts.length === 0
    ? { ...reasoning, efforts: [ReasoningEffort.HIGH] }
    : reasoning;
}

/** What a request asks for, and how that differs from what was selected. */
export interface ReasoningChoice {
  /** Whether the model thinks on this request. */
  readonly thinking: boolean;
  /** The effort level to send; `null` sends none (the model has no effort control, or thinking is off without one). */
  readonly effort: ReasoningEffort | null;
  readonly mode: ReasoningMode | null;
  /** Why `effort` is not the level asked for (explicitly or by default), for the caller's log. */
  readonly note?: string;
}

/** The part of a selection that says how to run the model. */
export type ReasoningRequest = Omit<ModelSelection, 'ref'>;

/** A selection the model cannot run as asked. */
export class ReasoningChoiceError extends Schema.TaggedError<ReasoningChoiceError>()(
  'ReasoningChoiceError',
  { message: Schema.String },
) {}

const rank = (effort: ReasoningEffort) => EFFORT_SCALE.indexOf(effort);

/**
 * The accepted level nearest to `wanted`; a tie goes to the higher level, so
 * a missing `medium` between `low` and `high` becomes `high`. Providers name
 * different levels, so a level chosen on one model is carried to another by
 * this rule.
 */
export function nearestEffort(
  accepted: readonly ReasoningEffort[],
  wanted: ReasoningEffort,
): ReasoningEffort | undefined {
  const distance = (effort: ReasoningEffort) =>
    Math.abs(rank(effort) - rank(wanted));
  const nearestThenHigher = Order.combine(
    Order.mapInput(Order.Number, distance),
    Order.mapInput(Order.Number, (effort: ReasoningEffort) => -rank(effort)),
  );
  return Arr.isReadonlyArrayNonEmpty(accepted)
    ? Arr.min(accepted, nearestThenHigher)
    : undefined;
}

const cannot = (message: string) =>
  Result.fail(new ReasoningChoiceError({ message }));

/**
 * How long a persistent turn may run: the deadline a direct API request
 * states (`wire`), and the same span in milliseconds for a caller that
 * keeps the deadline itself.
 */
export const PERSISTENT_DEADLINE = Object.freeze({
  wire: '24h',
  ms: 86_400_000,
} as const);

/** On a ChatGPT plan the caller keeps the deadline and states it in its own
 *  instructions. Only a direct API request asks the provider for a clock and
 *  a deadline. */
const callerKeepsDeadline = (route: ModelRoute | undefined): boolean =>
  route?.kind === 'session' && route.plan === 'chatgpt-subscription';

/**
 * How long, in milliseconds, the caller itself lets a turn of `request` run
 * on `route`: a persistent turn on a route whose provider keeps no deadline
 * for it. `undefined` when the provider keeps the deadline or the request
 * has none.
 */
export const agentTurnLimit = (
  request: ReasoningRequest,
  route: ModelRoute,
): number | undefined =>
  request.mode === 'persistent' && callerKeepsDeadline(route)
    ? PERSISTENT_DEADLINE.ms
    : undefined;

/** How {@link chooseReasoning} resolves a request the model cannot serve. */
export interface ChooseReasoningOptions {
  /** The user's saved level for this model, used when the selection names none. */
  readonly userEffort?: ReasoningEffort;
  /** The route the request is bound on, which decides who keeps a persistent turn's deadline. */
  readonly route?: ModelRoute;
}

/**
 * Decide thinking, effort and mode for one request.
 *
 * - The effort is the selection's, else the user's saved level, else
 *   `medium`.
 * - `none` turns thinking off; it is refused on a model that cannot stop
 *   thinking, as is thinking on a model that never thinks, because on/off
 *   changes the kind of answer, not its amount.
 * - Any other level the model lacks becomes the nearest level it has (ties
 *   go up), reported in `note`.
 *
 * A request the model cannot run as asked is the failure, a value the
 * caller branches on.
 */
export function chooseReasoning(
  config: Pick<ModelConfig, 'label' | 'provider' | 'reasoning' | 'modes'>,
  request: ReasoningRequest = {},
  options: ChooseReasoningOptions = {},
): Result.Result<ReasoningChoice, ReasoningChoiceError> {
  const reasoning = controlsOf(config);
  const label = config.label;

  if (
    request.mode !== undefined &&
    !(config.modes ?? []).includes(request.mode)
  ) {
    return cannot(`${label} has no ${request.mode} mode.`);
  }
  const mode = request.mode ?? null;
  const explicit = request.effort;
  if (mode === 'persistent') {
    if (explicit !== undefined)
      return cannot(
        'Persistent reasoning cannot be combined with a fixed effort.',
      );
    return Result.succeed({
      thinking: true,
      effort: null,
      mode: callerKeepsDeadline(options.route) ? null : mode,
    });
  }
  const wanted = explicit ?? options.userEffort ?? DEFAULT_EFFORT;

  if (reasoning === undefined) {
    if (explicit !== undefined && explicit !== ReasoningEffort.NONE) {
      return cannot(
        `${label} does not reason; it cannot take effort ${explicit}.`,
      );
    }
    return Result.succeed({ thinking: false, effort: null, mode });
  }

  if (wanted === ReasoningEffort.NONE) {
    if (reasoning.off === undefined) {
      if (explicit === undefined) {
        // Only the user's saved `none` asked for this; the model always
        // thinks, so the default applies instead.
        return Result.map(
          chooseReasoning(
            config,
            { ...request, effort: DEFAULT_EFFORT },
            { ...options, userEffort: undefined },
          ),
          (choice) => ({
            ...choice,
            note: `${label} cannot turn thinking off; using the default ${DEFAULT_EFFORT}.`,
          }),
        );
      }
      return cannot(`${label} cannot turn thinking off.`);
    }
    return Result.succeed({ thinking: false, effort: null, mode });
  }

  const effort = nearestEffort(reasoning.efforts, wanted);
  // A model with no levels of its own thinks without one.
  if (effort === undefined)
    return Result.succeed({
      thinking: true,
      effort: null,
      mode,
      note:
        explicit === undefined && options.userEffort === undefined
          ? undefined
          : `${label} has no effort levels; ignoring ${wanted}.`,
    });
  return Result.succeed({
    thinking: true,
    effort,
    mode,
    note:
      effort === wanted
        ? undefined
        : `${label} has no ${wanted} effort; using ${effort} (accepts ${reasoning.efforts.join(', ')}).`,
  });
}

/**
 * `selected` with the effort `choice` runs it at written in, so the string
 * runs the same whatever level the user saves later. One that names its
 * effort, or has none to name (a persistent mode, a model whose reasoning no
 * saved level changes), is itself.
 */
export function withChosenEffort(
  { id, config, request }: SelectedModel,
  choice: ReasoningChoice,
): string {
  const reasoning = controlsOf(config);
  if (
    reasoning === undefined ||
    request.effort !== undefined ||
    request.mode === 'persistent'
  )
    return id;
  const effort = choice.thinking ? choice.effort : ReasoningEffort.NONE;
  // A model with no levels can still be told not to think: naming a level
  // keeps it thinking.
  if (effort === null && reasoning.off === undefined) return id;
  return formatModelRef({
    ref: config.ref,
    ...request,
    effort: effort ?? DEFAULT_EFFORT,
  });
}

/**
 * How a request states a model's reasoning:
 *
 * - `acceptedEfforts`: the effort values it may send, the levels the model
 *   accepts while thinking plus `none` where `none` is how thinking is
 *   turned off;
 * - `wireEffort`: the effort it sends for a {@link chooseReasoning} choice,
 *   the chosen level, or `none` when thinking is off and `none` says so.
 */
export function wireReasoning(
  config: Pick<ModelConfig, 'provider' | 'reasoning'>,
): {
  readonly acceptedEfforts: readonly ReasoningEffort[];
  readonly wireEffort: (choice: ReasoningChoice) => ReasoningEffort | null;
} {
  const reasoning = controlsOf(config);
  const offSendsNone = reasoning?.off !== undefined;
  return {
    acceptedEfforts:
      reasoning === undefined
        ? []
        : [
            ...(offSendsNone ? [ReasoningEffort.NONE] : []),
            ...reasoning.efforts,
          ],
    wireEffort: (choice) =>
      choice.thinking || !offSendsNone
        ? choice.effort
        : (choice.effort ?? ReasoningEffort.NONE),
  };
}
