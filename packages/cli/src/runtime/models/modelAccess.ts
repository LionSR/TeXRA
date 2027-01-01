// Third-party imports
import { Effect } from 'effect';

import { LaunchRefused } from '@texra-ai/worldline';

// Local imports
import type { RunModelCandidate } from '@texra-ai/worldline/host';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
import { joinFacts } from '@texra-ai/worldline/schemas';
import {
  isModelOptionData,
  type AgentModelOption,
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

/**
 * The line under a model's name in the picker: why it cannot be switched to,
 * how it is paid for and its reasoning setting. `reasoning` is the row's own
 * unless the picker holds a level chosen and not yet applied.
 */
export function cliModelItemDescription(
  model: CliPickerModel['row'],
  disabledReason: string | undefined,
  reasoning: string | undefined,
): string {
  if (!isModelOptionData(model)) return joinFacts([model.value, reasoning]);
  const choice = reasoning ?? model.reasoning;
  const status = joinFacts([
    modelAvailabilityLabel(model),
    choice && `reasoning: ${choice}`,
  ]);
  return disabledReason ? `${disabledReason}; ${status}` : status;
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
    options: {
      readonly config: ConfigProvider;
      /** What to do about a model that cannot run, as one sentence, on a
       *  surface with its own way to add a key. With no model at all, the
       *  shell's `texra setup` stands in for it. */
      readonly recovery?: string;
    },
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
      options.config,
      resolved,
    );
    const unavailable = (model: string): string => {
      // With nothing to run on, what to set up matters and not which model.
      if (runnable.length === 0)
        return formatCliNoRunnableModelsMessage(options.recovery);
      const entry = rows.find((row) => row.value === model);
      const status = entry ? ` (${modelAvailabilityLabel(entry)})` : '';
      return [
        `Model "${spelled.get(model) ?? model}" is not available${status}.`,
        `Available models: ${runnable.join(', ')}.`,
        ...(options.recovery ? [options.recovery] : []),
      ].join(' ');
    };
    if (decision?._tag === 'Chosen' || decision?._tag === 'Fallback')
      return {
        model: decision.model,
        /** Which candidate the choice ended on. */
        reason: decision.reason,
        // The rows know why the model cannot run, which the decision's own
        // notice does not say.
        notice:
          decision._tag === 'Fallback'
            ? `${unavailable(decision.from)} Using "${decision.model}" instead.`
            : undefined,
      };
    const requestedModel = (decision?.model ?? resolved[0]?.model) || '<empty>';
    return yield* new LaunchRefused({ message: unavailable(requestedModel) });
  },
);
