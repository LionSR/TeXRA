import { Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import { MODEL_CONFIGS, modelRefOf } from '@texra-ai/llm';

import {
  modelOptionsFor,
  setModelEnabled,
  type ModelVerdict,
} from '@texra-ai/worldline/host';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import {
  isModelOptionAvailable,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { loadModelOptions, modelOptionsFrom } from '@texra/model/modelOptions';
import type {
  AgentModelOption,
  ModelOptionData,
} from '@texra/shared/pickerOptions';
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';

import {
  CLI_SETUP_RECOVERY,
  cliModelStatus,
  NO_RUNNABLE_MODEL_COPY,
} from '../runtime/models/modelAccess';
import {
  resolveKnownCliModelId,
  unknownCliModelMessage,
} from '../runtime/platform/cliConfig';
import { CliExitCode } from '../runtime/platform/exitCodes';
import { cliPlatform } from '../runtime/platform/initPlatform';
import { writeTextStderr } from '../runtime/platform/logSinks';

import { AGENT_CONFIG, boolFlag, cliCommand } from './_helpers/cliCommand';
import { cliAgent } from '../runtime/models/launchDefaults';
import { safeTerminalText } from '../runtime/terminal/terminalText';
import {
  cliResult,
  emitCliResult,
  emitPagedCliResult,
} from '../runtime/platform/output';
import { failUsage, type CliContext } from '../runtime/platform/cliContext';

/**
 * The report every model command gives when its runtime, platform or model
 * read fails: one stderr line and `ModelOrNetworkError`. Each command hands
 * it to `cliCommand` as its `catchExitCode`, which receives every
 * failure of the runtime build and of the program. Opening the platform
 * and reading the model options touch only local stores, so no failure here
 * is a network one.
 */
function reportModelPlatformFailure(cause: unknown): number {
  writeTextStderr(`texra: could not list models: ${toErrorMessage(cause)}`);
  return CliExitCode.ModelOrNetworkError;
}

/**
 * Output projection for JSON/NDJSON: the model id is addressable under the
 * same key (`.id`) as every other CLI resource (`agents`, `history`).
 *
 * The record is the whole of `ModelOptionData`, so it follows that schema:
 * `availability` (the machine-readable kind) is what a consumer reads;
 * the human label for a kind is `modelAvailabilityLabel`.
 */
function cliModelRecord<M extends AgentModelOption>(
  model: M,
): { id: string } & Omit<M, 'value'> {
  const { value, ...rest } = model;
  return { id: value, ...rest };
}

const listModels = Effect.fn('listModels')(function* (
  context: CliContext,
  includeUnavailable: boolean,
  name: string | undefined,
) {
  const services = yield* cliPlatform;
  const agent = yield* cliAgent(name);
  if (agent) {
    const models = yield* agent.listModels;
    return yield* emitPagedCliResult(
      cliResult(
        'model',
        models.map(cliModelRecord),
        safeTerminalText(
          models
            .map(({ value, label, efforts }) => {
              const variants = efforts?.variants?.map(
                ({ level, value }) => `${level}=${value}`,
              );
              return [
                value,
                label,
                value === agent.defaultModel ? 'default' : '',
                variants?.length
                  ? `variants ${variants.join(', ')}`
                  : efforts?.levels.length &&
                    `efforts ${efforts.levels.join(', ')}`,
              ]
                .filter(Boolean)
                .join('\t');
            })
            .join('\n'),
        ),
      ),
    );
  }
  const models = yield* loadModelOptions(
    services.roots,
    includeUnavailable ? Object.keys(MODEL_CONFIGS) : undefined,
  );

  const listedModels = includeUnavailable
    ? models
    : models.filter(isModelOptionAvailable);
  if (context.outputFormat === 'text' && listedModels.length === 0) {
    writeTextStderr(
      [
        NO_RUNNABLE_MODEL_COPY,
        ...(includeUnavailable
          ? []
          : [
              'Run `texra models list --all` to see unavailable models and access status.',
            ]),
        CLI_SETUP_RECOVERY,
      ].join('\n'),
    );
  }
  const records = listedModels.map(cliModelRecord);
  yield* emitPagedCliResult(
    cliResult(
      'model',
      records,
      listedModels
        .map(
          (model) => `${model.value}\t${model.label}\t${cliModelStatus(model)}`,
        )
        .join('\n'),
    ),
  );
});

/** The listed model `model` names: its exact id, the same id in another
 *  case, or the id a CLI spelling resolves to. */
function findListed(
  verdicts: readonly ModelVerdict[],
  model: string,
): ModelVerdict | undefined {
  const exact = verdicts.find((entry) => entry.model === model);
  if (exact) return exact;

  const lower = model.toLowerCase();
  const lowerMatch = verdicts.find(
    (entry) => entry.model.toLowerCase() === lower,
  );
  if (lowerMatch) return lowerMatch;

  const canonical = resolveKnownCliModelId(model);
  if (!canonical) return undefined;
  return verdicts.find((entry) => entry.model === canonical);
}

/**
 * The verdict `texra models show` describes: the listed model a CLI
 * spelling names (`grok-4.7`, `Opus 5.6`), else the catalog model it names
 * that the picker does not list, read on its own.
 */
const readShownVerdict = Effect.fn('readShownVerdict')(function* (
  model: string,
  stores: SettingsStores,
) {
  const trimmed = model.trim();
  const read = yield* modelOptionsFor(stores);
  const listed = findListed(yield* read.enabled, trimmed);
  if (listed || trimmed.length === 0) return listed;

  const hidden = resolveKnownCliModelId(trimmed);
  if (hidden == null) return undefined;
  const [verdict] = yield* read.named([hidden]);
  return verdict;
});

function formatCliModelDetails(model: ModelOptionData): string {
  const lines: string[] = [];
  lines.push(`id: ${model.value}`);
  lines.push(`label: ${model.label}`);
  if (model.provider) lines.push(`provider: ${model.provider}`);
  lines.push(`availability: ${modelAvailabilityLabel(model)}`);
  // Why it cannot run is the verdict's own sentence; how to add a key
  // from a shell is the terminal's.
  if (model.unavailableReason) lines.push(`reason: ${model.unavailableReason}`);
  if (model.availability === 'missing-key')
    lines.push(`recovery: ${CLI_SETUP_RECOVERY}`);
  if (model.context) lines.push(`context: ${model.context}`);
  if (model.reasoning) lines.push(`reasoning: ${model.reasoning}`);
  if (model.cost) lines.push(`cost: ${model.cost}`);
  if (model.hint) {
    lines.push('');
    lines.push(model.hint);
  }
  return lines.join('\n');
}

const showModel = Effect.fn('showModel')(function* (id: string) {
  const services = yield* cliPlatform;
  const verdict = yield* readShownVerdict(id, services.roots);

  if (!verdict) {
    return yield* failUsage(unknownCliModelMessage(id));
  }

  // A reference with `@effort` or `+mode` is valid when a run's bind takes
  // it: the model's verdict carries that decision.
  const sent = 'config' in verdict ? verdict.reasoning?.sent : undefined;
  if (sent !== undefined && 'refused' in sent) {
    return yield* failUsage(`Cannot use ${id}: ${sent.refused}`);
  }

  const [entry] = modelOptionsFrom([verdict]);
  yield* emitCliResult(
    cliResult('model', cliModelRecord(entry), formatCliModelDetails(entry)),
  );
});

const modelsListCommand = cliCommand('list', {
  description: 'List available models',
  config: {
    agent: AGENT_CONFIG.agent.pipe(
      Flag.withDescription("List a coding agent's own models instead"),
    ),
    all: boolFlag('all', 'Include unavailable models with their access status'),
  },
  run: (context, input) =>
    listModels(context, input.all, Option.getOrUndefined(input.agent)),
  catchExitCode: reportModelPlatformFailure,
});

const modelsShowCommand = cliCommand('show', {
  description: 'Show one model',
  config: {
    id: Argument.String('id').pipe(
      Argument.withDescription(
        'Model ID from `texra models list` (case-insensitive)',
      ),
    ),
  },
  run: (_, input) => showModel(input.id),
  catchExitCode: reportModelPlatformFailure,
});

/** `texra models enable` and `disable`: the model list of `/config`, for a
 *  script. */
const modelSwitchCommand = (name: 'enable' | 'disable', description: string) =>
  cliCommand(name, {
    description,
    config: {
      id: Argument.String('id').pipe(
        Argument.withDescription(
          'Model id, as `texra models list --all` shows it',
        ),
      ),
    },
    run: Effect.fn('modelSwitchCommand.run')(function* (_, { id }) {
      const { roots } = yield* cliPlatform;
      const known = resolveKnownCliModelId(id);
      if (!known) return yield* failUsage(unknownCliModelMessage(id));
      // Being listed belongs to the model, not to an effort or mode suffix.
      const model = modelRefOf(known);
      const list = yield* setModelEnabled({
        model,
        enabled: name === 'enable',
        stores: roots,
      }).pipe(Effect.catch((error) => failUsage(toErrorMessage(error))));
      const enabled = list.includes(model);
      yield* emitCliResult({
        json: { model, enabled, list },
        ndjson: {
          kind: 'model-enabled',
          model: { id: model, enabled, list },
        },
        text: `${enabled ? 'Enabled' : 'Disabled'} ${model} in the model picker.`,
      });
    }),
    catchExitCode: reportModelPlatformFailure,
  });

export const modelsCommand = Command.make('models').pipe(
  Command.withDescription('Inspect and manage TeXRA models'),
  Command.withSubcommands([
    modelsListCommand,
    modelsShowCommand,
    modelSwitchCommand('enable', 'Add a model to the picker'),
    modelSwitchCommand('disable', 'Remove a model from the picker'),
  ]),
);
