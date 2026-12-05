// Third-party imports
import { Effect } from 'effect';

import { LaunchRefused } from '@texra-ai/worldline';

// Local imports
import type { RunModelCandidate } from '@texra-ai/worldline/host';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { isModelOptionAvailable, joinFacts } from '@texra-ai/worldline/schemas';
import { codingPlanForUsageRoute } from '@texra/shared/model/codingPlans';
import type { ModelOptionData } from '@texra/shared/pickerOptions';
import { chooseLaunchModel } from '@texra/model/setupCredentialAccess';

// Local file imports
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';
import { resolveKnownCliModelId } from '../platform/cliConfig';

export interface CliModelPickerItem {
  readonly value: string;
  readonly label: string;
  readonly description: string;
  readonly disabled?: boolean;
  /** Why the model cannot be switched to now, when it cannot. */
  readonly disabledReason?: string;
}

/**
 * The shape both success returns below satisfy. Not exported: the resolution
 * reaches callers as the success channel of `selectCliRunnableModel`'s
 * Effect, so there is no second name for it to travel under.
 */
interface CliRunnableModelResolution {
  readonly model: string;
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
export const CLI_SETUP_RECOVERY = 'Add a provider API key with `texra setup`.';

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

/**
 * The picker row's access, naming the coding plan when one pays for the next
 * request (the option's `usageRoute`, decided by the picker).
 */
function formatModelStatusForCli(model: ModelOptionData): string {
  const plan = codingPlanForUsageRoute(model.usageRoute);
  return `api: ${plan?.displayName ?? cliModelStatus(model)}`;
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
  model: ModelOptionData,
  disabledReason: string | undefined,
  reasoning: string | undefined = model.reasoning,
): string {
  const status = joinFacts([
    formatModelStatusForCli(model),
    reasoning && `reasoning setting: ${reasoning}`,
  ]);
  return disabledReason ? `${disabledReason}; ${status}` : status;
}

export function modelSelectItemsForCli(
  models: readonly ModelOptionData[],
  getModelSwitchDisabledReason: GetModelSwitchDisabledReason,
) {
  return Effect.forEach(
    models.filter(isModelOptionAvailable),
    Effect.fnUntraced(function* (model) {
      const disabledReason = yield* getModelSwitchDisabledReason(model.value);
      return {
        value: model.value,
        label: model.label || model.value,
        description: cliModelItemDescription(model, disabledReason),
        disabled: disabledReason != null,
        disabledReason,
      } satisfies CliModelPickerItem;
    }),
  );
}

type CliAvailableModelsMessageOptions = Pick<
  CliRunnableModelOptions,
  'recovery'
>;

function formatAvailableModels(
  ids: readonly string[],
  options: CliAvailableModelsMessageOptions,
): string {
  if (ids.length > 0) return `Available models: ${ids.join(', ')}.`;
  return formatCliNoRunnableModelsMessage(options.recovery);
}

function formatUnavailableModelMessage(
  model: string,
  entry: ModelOptionData | undefined,
  availableIds: readonly string[],
  options: CliAvailableModelsMessageOptions,
): string {
  const status = entry ? ` (${cliModelStatus(entry)})` : '';
  return `Model "${model}" is not available${status}. ${formatAvailableModels(availableIds, options)}`;
}

/**
 * The model a CLI run takes, from its candidates: the app decides
 * (`chooseLaunchModel`), and this words a fallback's notice and a refusal.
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
      return { model: decision.model } satisfies CliRunnableModelResolution;
    }
    if (decision?._tag === 'Fallback') {
      // The rows know why the model cannot run, which the decision's own
      // notice does not say.
      return {
        model: decision.model,
        notice: `${unavailable(decision.from.model)} Using "${decision.model}" instead.`,
      } satisfies CliRunnableModelResolution;
    }
    const requestedModel = (decision?.model ?? resolved[0]?.model) || '<empty>';
    return yield* new LaunchRefused({ message: unavailable(requestedModel) });
  },
);
