// Third-party imports
import { Effect } from 'effect';

import { LaunchRefused } from '@texra-ai/worldline';

// Local imports
import type {
  RunModelCandidate,
  RunModelDecision,
} from '@texra-ai/worldline/host';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { isModelOptionAvailable, joinFacts } from '@texra-ai/worldline/schemas';
import {
  isModelOptionData,
  type AgentModelOption,
  type ModelOptionData,
} from '@texra/shared/pickerOptions';
import { chooseLaunchModel } from '@texra/model/modelOptions';

// Local file imports
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';
import { resolveKnownCliModelId } from '../platform/cliConfig';

/** A model the picker lists. */
export interface CliPickerModel {
  readonly row: AgentModelOption;
  /** Why the model cannot be switched to now, when it cannot. */
  readonly disabledReason: string | undefined;
}

/**
 * The shape both success returns below satisfy. Not exported: the resolution
 * reaches callers as the success channel of `selectCliRunnableModel`'s
 * Effect, so there is no second name for it to travel under.
 */
interface CliRunnableModelResolution {
  readonly model: string;
  /** Which candidate the choice ended on. */
  readonly reason: RunModelDecision['reason'];
  readonly notice?: string;
}

interface CliRunnableModelOptions {
  readonly stores: SettingsStores;
  /** What to do when no model can run, as one sentence; the shell's
   *  `texra setup` unless the surface has its own way to add a key. */
  readonly recovery?: string;
}

/** The one sentence the terminal says when no model can run. */
export const NO_RUNNABLE_MODEL_COPY = 'No models are currently available.';

/** Points shell users at the guided setup picker rather than leaving them
 *  to figure out key storage on their own. */
export const CLI_SETUP_RECOVERY =
  'Sign in to a subscription or add an API key with `texra setup`.';

export function formatCliNoRunnableModelsMessage(
  recovery: string = CLI_SETUP_RECOVERY,
): string {
  return `${NO_RUNNABLE_MODEL_COPY} ${recovery}`;
}

/** A row's availability as the terminal's sentence-case rows read it: the
 *  kind's label, lower-cased. */
export function cliModelStatus(model: ModelOptionData): string {
  return modelAvailabilityLabel(model).toLowerCase();
}

// Reason a given model id cannot be switched to right now, or undefined if it can.
export type GetModelSwitchDisabledReason = (
  model: string,
) => Effect.Effect<string | undefined, Error>;

/**
 * The line under a model's name in the picker: why it cannot be switched to,
 * how it is paid for and its reasoning setting. `reasoning` is the row's own
 * unless the picker holds a level chosen and not yet applied.
 */
export function cliModelItemDescription(
  model: CliPickerModel['row'],
  disabledReason: string | undefined,
  reasoning?: string,
): string {
  if (!isModelOptionData(model)) return joinFacts([model.value, reasoning]);
  const choice = reasoning ?? model.reasoning;
  const status = joinFacts([
    cliModelStatus(model),
    choice && `reasoning: ${choice}`,
  ]);
  return disabledReason ? `${disabledReason}; ${status}` : status;
}

/** The available models, each with why it cannot be switched to now. */
export function cliPickerModels(
  models: readonly CliPickerModel['row'][],
  getModelSwitchDisabledReason: GetModelSwitchDisabledReason,
) {
  return Effect.forEach(
    models.filter(
      (row) => !isModelOptionData(row) || isModelOptionAvailable(row),
    ),
    (row) =>
      Effect.map(
        getModelSwitchDisabledReason(row.value),
        (disabledReason): CliPickerModel => ({ row, disabledReason }),
      ),
  );
}

type CliAvailableModelsMessageOptions = Pick<
  CliRunnableModelOptions,
  'recovery'
>;

function formatUnavailableModelMessage(
  model: string,
  entry: ModelOptionData | undefined,
  availableIds: readonly string[],
  options: CliAvailableModelsMessageOptions,
): string {
  // With nothing to run on, what to set up matters and not which model.
  if (availableIds.length === 0)
    return formatCliNoRunnableModelsMessage(options.recovery);
  const status = entry ? ` (${cliModelStatus(entry)})` : '';
  return `Model "${model}" is not available${status}. Available models: ${availableIds.join(', ')}.`;
}

/**
 * The model a CLI run takes, from its candidates: the app decides
 * (`chooseLaunchModel`), and this words a fallback's notice and a rejection.
 * A candidate's CLI spelling resolves to its catalog id first; a message
 * names the model as the person spelled it.
 */
export const selectCliRunnableModel = Effect.fn('selectCliRunnableModel')(
  function* (
    candidates: readonly RunModelCandidate[],
    options: CliRunnableModelOptions,
  ) {
    const spelled = new Map<string, string>();
    const resolved = candidates.flatMap((candidate) => {
      const given = candidate.model?.trim();
      if (!given) return [];
      const model = resolveKnownCliModelId(given) ?? given;
      if (!spelled.has(model)) spelled.set(model, given);
      return [{ ...candidate, model }];
    });
    const { decision, rows, runnable } = yield* chooseLaunchModel(
      options.stores,
      resolved,
    );
    const unavailable = (model: string) =>
      formatUnavailableModelMessage(
        spelled.get(model) ?? model,
        rows.find((row) => row.value === model),
        runnable,
        options,
      );

    if (decision?._tag === 'Chosen') {
      return {
        model: decision.model,
        reason: decision.reason,
      } satisfies CliRunnableModelResolution;
    }
    if (decision?._tag === 'Fallback') {
      // The rows know why the model cannot run, which the decision's own
      // notice does not say.
      return {
        model: decision.model,
        reason: decision.reason,
        notice: `${unavailable(decision.from)} Using "${decision.model}" instead.`,
      } satisfies CliRunnableModelResolution;
    }
    const requestedModel = (decision?.model ?? resolved[0]?.model) || '<empty>';
    return yield* new LaunchRefused({ message: unavailable(requestedModel) });
  },
);
