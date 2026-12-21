import { Effect, Option } from 'effect';
import { Argument, Command } from 'effect/cli';

import { MODELS } from '@texra-ai/llm';

import { modelOptionsFor, type ModelVerdict } from '@texra-ai/worldline/host';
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
import { enabledLabel } from '@ui/copy/format';
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';

import {
  listCliEnabledModelCatalog,
  setCliModelEnabled,
} from '../runtime/models/enabledModels';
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
 * The record is the whole of `ModelOptionData`, so it follows that schema: at
 * 1.0 the fanned-out `availabilityLabel`, `requiresKey` and `disabled` keys are
 * gone and `availability` (the machine-readable kind) is what a consumer reads;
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
    includeUnavailable ? MODELS : undefined,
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
    ...AGENT_CONFIG,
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

const listEnabledModels = Effect.fn('listEnabledModels')(function* () {
  const services = yield* cliPlatform;
  const { enabled, rows } = yield* listCliEnabledModelCatalog(services.roots);
  // The record a script reads names a model by `id`, as every other
  // `texra models` record does.
  const catalog = rows.map((row) => ({
    id: row.ref,
    label: row.label,
    provider: row.provider,
    enabled: row.enabled,
    deprecated: row.deprecated,
  }));
  yield* emitPagedCliResult({
    json: { enabled, catalog },
    ndjson: [
      { kind: 'models-enabled' as const, models: enabled },
      ...catalog.map((model) => ({
        kind: 'model-catalog' as const,
        model,
      })),
    ],
    text: catalog
      .map(
        (model) =>
          `${enabledLabel(model.enabled)}\t${model.id}\t${model.label}\t${model.provider}`,
      )
      .join('\n'),
  });
});

const setModelEnabled = Effect.fn('setModelEnabled')(function* (
  id: string,
  enabled: boolean,
) {
  const services = yield* cliPlatform;
  return yield* setCliModelEnabled(services.roots, id, enabled).pipe(
    Effect.flatMap((result) =>
      emitCliResult({
        json: result,
        ndjson: {
          kind: 'model-enabled',
          model: {
            id: result.model,
            enabled: result.enabled,
            list: result.list,
          },
        },
        text: result.enabled
          ? `Enabled ${result.model} in the model picker.`
          : `Disabled ${result.model} in the model picker.`,
      }),
    ),
    Effect.catchCause((cause) => failUsage(toErrorMessage(cause))),
  );
});

const modelsEnabledCommand = cliCommand('enabled', {
  description: 'List models enabled in pickers (`/model`)',
  config: {},
  run: () => listEnabledModels(),
  catchExitCode: reportModelPlatformFailure,
});

const modelsEnableCommand = cliCommand('enable', {
  description: 'Add a model to the picker',
  config: {
    id: Argument.String('id').pipe(
      Argument.withDescription(
        'Model id, as `texra models list --all` shows it',
      ),
    ),
  },
  run: (_, input) => setModelEnabled(input.id, true),
  catchExitCode: reportModelPlatformFailure,
});

const modelsDisableCommand = cliCommand('disable', {
  description: 'Remove a model from the picker',
  config: {
    id: Argument.String('id').pipe(
      Argument.withDescription(
        'Model id currently shown by `texra models enabled`',
      ),
    ),
  },
  run: (_, input) => setModelEnabled(input.id, false),
  catchExitCode: reportModelPlatformFailure,
});

export const modelsCommand = Command.make('models').pipe(
  Command.withDescription('Inspect and manage TeXRA models'),
  Command.withSubcommands([
    modelsListCommand,
    modelsShowCommand,
    modelsEnabledCommand,
    modelsEnableCommand,
    modelsDisableCommand,
  ]),
);
