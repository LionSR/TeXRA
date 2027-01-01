import { Effect, Option, Result } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import { failUsage, type CliContext } from '../runtime/platform/cliContext';
import { cliAgent, selectCliRunModel } from '../runtime/models/launchDefaults';
import { entryAgent } from '@texra/agent/entryAgent';
import { cliPlatform } from '../runtime/platform/initPlatform';

import {
  AGENT_CONFIG,
  cliCommand,
  modelFlag,
  SKILL_SOURCES_CONFIG,
} from './_helpers/cliCommand';
import { emitCliResult } from '../runtime/platform/output';
import { resolveFileBackedInstruction } from './_helpers/instructionFile';
import { executeCliConfig } from '../runtime/headless/executeCli';
import { formatToolUseAgentRunInstruction } from './_helpers/runInstructions';
import { toolUseResultText } from '../runtime/headless/terminalStatus';
import { withExpandedRunInputs } from '../runtime/headless/runInputs';
import { programLaunch } from '@texra-ai/worldline/host';

const fileFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withMetavar('file'),
    Flag.withDescription(description),
  );

const RUN_CONFIG = {
  ...SKILL_SOURCES_CONFIG,
  program: Argument.String('program').pipe(
    Argument.withDescription(
      'Program to run, over any --input files; without one, the assistant answers --instruction once',
    ),
    Argument.optional,
  ),
  input: fileFlag(
    'input',
    'Text or supported media file passed to the agent (repeatable; use `-` for text stdin)',
  ).pipe(Flag.withAlias('i'), Flag.atLeast(0)),
  context: fileFlag(
    'context',
    'Read-only context file passed to the agent (repeatable; use `-` to read stdin)',
  ).pipe(Flag.withAlias('c'), Flag.atLeast(0)),
  model: modelFlag('Model for the agent'),
  ...AGENT_CONFIG,
  instruction: Flag.String('instruction').pipe(
    Flag.withDescription(
      'Instruction for the assistant, or passed to the program (required, or --instruction-file, when no program is named)',
    ),
    Flag.optional,
  ),
  instructionFile: fileFlag(
    'instruction-file',
    'File whose contents are passed before --instruction when both are set',
  ).pipe(Flag.optional),
};

/**
 * `texra run [program]`: the one headless run command. A name a plugin
 * registers as a program runs that program, which says itself what files or
 * instruction it needs; with no name the entry agent, or the agent CLI
 * `--agent` names, takes a required instruction and runs one model/tool
 * cycle over the named files.
 */
const runHeadless = Effect.fn('runHeadless')(function* (
  context: CliContext,
  input: Command.Command.Config.Infer<typeof RUN_CONFIG>,
) {
  const name = Option.getOrUndefined(input.program);
  const agentName = Option.getOrUndefined(input.agent);
  const modelName = Option.getOrUndefined(input.model);
  const instruction = yield* resolveFileBackedInstruction(
    Option.getOrElse(input.instruction, () => ''),
    Option.getOrUndefined(input.instructionFile),
    context.cwd,
  );
  // Rejecting it before the platform init keeps a plain usage error cheap.
  if (name === undefined && !instruction)
    return yield* failUsage(
      'Provide --instruction or --instruction-file, or a program name.',
    );
  const services = yield* cliPlatform;
  if (Result.isSuccess(services.service) && context.skillSourcePaths.length > 0)
    return yield* failUsage(
      'The TeXRA service runs this task and reads no --source folder. Run `texra service stop` first, or omit --source.',
    );
  if (name !== undefined && agentName !== undefined)
    return yield* failUsage(
      'A TeXRA program runs on its native model. Omit --agent or the program name.',
    );
  // The harness names an unknown program and the ones that exist; the
  // terminal adds only its own other way to run.
  const program =
    name === undefined
      ? undefined
      : yield* programLaunch(name, {}, services.roots).pipe(
          Effect.catchTag('LaunchRefused', ({ message }) =>
            failUsage(
              `${message} Leave the name out to have the assistant answer --instruction.`,
            ),
          ),
        );
  const agent = (yield* cliAgent(agentName))?.launch(modelName);
  const agentModel = program
    ? undefined
    : (agent?.model ?? (yield* selectCliRunModel(context, modelName, 'chat')));

  return yield* withExpandedRunInputs(
    input.input,
    input.context,
    context.cwd,
    program ? 'program' : 'agent',
    Effect.fnUntraced(function* ({ durable, ...files }) {
      const launch = {
        model:
          agentModel ?? (yield* selectCliRunModel(context, modelName, 'run')),
        ...files,
        instruction,
        workingDirectory: context.cwd,
      };
      const { result, exitCode } = yield* executeCliConfig(
        program
          ? { ...launch, ...program }
          : {
              ...(agent?.chat ?? entryAgent()),
              ...launch,
              instruction: formatToolUseAgentRunInstruction({
                ...files,
                instruction,
              }),
              displayInstruction: instruction,
            },
        context,
        {
          services,
          recoveryInputIsDurable: durable,
          externalAgent: agent?.externalAgent,
        },
      );
      // The run's reply, in the requested format.
      if (result !== undefined)
        yield* emitCliResult({
          json: result,
          ndjson: [{ kind: 'agent-result', result }],
          text: toolUseResultText(result),
        });
      return exitCode;
    }),
  );
});

export const headlessRunCommand = cliCommand('run', {
  description:
    'Run one instruction, or a program, headlessly. Commands and edits run without asking. A question for you is declined.',
  config: RUN_CONFIG,
  run: runHeadless,
}).pipe(
  Command.withShortDescription('Run one instruction, or a program, headlessly'),
);
