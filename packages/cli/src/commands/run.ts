import { Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import {
  failUsage,
  type CliContext,
  type CliInvocation,
} from '../runtime/platform/cliContext';
import { selectCliRunModel } from '../runtime/models/launchDefaults';
import { entryAgent } from '@texra/agent/entryAgent';
import {
  CODING_AGENTS,
  codingAgent,
} from '@texra/tools/agentCli/externalAgents';
import {
  cliPlatform,
  type CliPlatform,
  type CliPlatformServices,
} from '../runtime/platform/initPlatform';

import {
  cliCommand,
  modelFlag,
  SKILL_SOURCES_CONFIG,
} from './_helpers/cliCommand';
import { emitCliResult } from '../runtime/platform/output';
import { resolveFileBackedInstruction } from './_helpers/instructionFile';
import {
  executeCliConfig,
  type CliExecuteOptions,
} from '../runtime/headless/executeCli';
import { formatToolUseAgentRunInstruction } from './_helpers/runInstructions';
import { toolUseResultText } from '../runtime/headless/terminalStatus';
import { withExpandedRunInputs } from '../runtime/headless/runInputs';
import type { Sessions } from '@texra-ai/worldline';
import { programLaunch, type ProcessServices } from '@texra-ai/worldline/host';
import type { AgentConfigPayload } from '@texra-ai/worldline/schemas';

interface HeadlessRunInit {
  /** A program's name; absent, the entry agent answers the instruction. */
  readonly program?: string;
  readonly inputFiles: string[];
  readonly contextFiles: string[];
  readonly model?: string;
  /** The agent CLI that answers the instruction in place of TeXRA's own agent. */
  readonly agent?: string;
  readonly instruction: string;
  readonly instructionFile?: string;
}

/**
 * `texra run [program]`: the one headless run command. A name a plugin
 * registers as a program runs that program over `--input` files; with no
 * name the entry agent takes a required instruction (`--instruction`,
 * `--instruction-file`, or both) and runs one model/tool cycle.
 */
const runHeadlessAgent = Effect.fn('runHeadlessAgent')(function* (
  context: CliContext,
  init: HeadlessRunInit,
): Effect.fn.Return<
  number,
  Error,
  ProcessServices | Sessions | CliPlatform | CliInvocation
> {
  const instruction = yield* resolveFileBackedInstruction(init, context.cwd);
  // Nothing can run this: a program needs at least one input file, the
  // agent an instruction. Rejecting it before the platform init keeps a
  // plain usage error cheap.
  if (!instruction && init.inputFiles.length === 0) {
    return yield* failUsage(
      'Provide --instruction or --instruction-file, or a program name with --input.',
    );
  }

  const services = yield* cliPlatform;
  const { program: name } = init;
  if (name === undefined)
    return yield* runToolUseAgent(context, init, instruction, services);
  // The harness names an unknown program and the ones that exist; the
  // terminal adds only its own other way to run.
  const program = yield* programLaunch(name, {}, services.roots).pipe(
    Effect.catchTag('LaunchRefused', ({ message }) =>
      failUsage(
        `${message} Leave the name out to have the assistant answer --instruction.`,
      ),
    ),
  );

  return yield* withExpandedRunInputs(
    init.inputFiles,
    init.contextFiles,
    context.cwd,
    'program',
    Effect.fnUntraced(function* ({
      inputFiles,
      mediaFiles,
      contextFiles,
      writtenFiles,
    }) {
      const model = yield* selectCliRunModel(
        context,
        init.model,
        'run',
        services.roots,
      );
      const launch = {
        model,
        inputFiles,
        mediaFiles,
        contextFiles,
        instruction,
        workingDirectory: context.cwd,
      };
      const config: AgentConfigPayload = { ...launch, ...program };

      return yield* executeCliRun(config, context, {
        services,
        recoveryInputIsDurable: writtenFiles.length === 0,
      });
    }),
  );
});

/**
 * The tool-use half of `texra run`: one model/tool cycle over the named
 * workspace files.
 */
const runToolUseAgent = Effect.fn('runToolUseAgent')(function* (
  context: CliContext,
  init: HeadlessRunInit,
  instruction: string,
  services: CliPlatformServices,
): Effect.fn.Return<number, Error, ProcessServices | CliInvocation> {
  if (!instruction) {
    return yield* failUsage('Provide --instruction or --instruction-file.');
  }

  const { agent } = init;
  const agentModel =
    agent === undefined ? undefined : codingAgent(agent)?.defaultModel;
  if (agent !== undefined && agentModel === undefined) {
    return yield* failUsage(
      `Unknown --agent "${agent}". Choose one of: ${Object.keys(CODING_AGENTS).join(', ')}.`,
    );
  }
  // An agent CLI reaches its model on its own sign-in, so no route of
  // TeXRA's has to serve the model the task names.
  const model =
    agentModel === undefined
      ? yield* selectCliRunModel(context, init.model, 'chat', services.roots)
      : (init.model ?? agentModel);

  return yield* withExpandedRunInputs(
    init.inputFiles,
    init.contextFiles,
    context.cwd,
    'agent',
    Effect.fnUntraced(function* ({
      inputFiles,
      mediaFiles,
      contextFiles,
      writtenFiles,
    }) {
      const config: AgentConfigPayload = {
        // The agent CLI brings its own prompt and tools.
        ...(agent === undefined
          ? entryAgent()
          : { label: agent, system: '', tools: [] }),
        model,
        inputFiles,
        mediaFiles,
        contextFiles,
        instruction: formatToolUseAgentRunInstruction({
          // An agent CLI is sent no media: it reads the files by path.
          inputFiles:
            agent === undefined ? inputFiles : [...inputFiles, ...mediaFiles],
          contextFiles,
          instruction,
        }),
        displayInstruction: instruction,
        workingDirectory: context.cwd,
      };

      return yield* executeCliRun(config, context, {
        services,
        recoveryInputIsDurable: writtenFiles.length === 0,
        externalAgent: agent,
      });
    }),
  );
});

/**
 * Run a config headless through the shared CLI run skeleton and print its
 * result, the run's reply, in the requested format; the outcome is the exit
 * code. Shared by `texra run` (fresh runs) and `texra resume` (a program's
 * continuation under the persisted run id).
 */
export const executeCliRun = Effect.fn('executeCliRun')(function* (
  config: AgentConfigPayload,
  runContext: CliContext,
  options: CliExecuteOptions,
): Effect.fn.Return<number, Error, ProcessServices | CliInvocation> {
  const { result, exitCode } = yield* executeCliConfig(
    config,
    runContext,
    options,
  );
  if (result === undefined) return exitCode;

  yield* emitCliResult({
    json: result,
    ndjson: { kind: 'agent-result', result },
    text: toolUseResultText(result),
  });

  return exitCode;
});

const fileFlag = (name: string, description: string) =>
  Flag.String(name).pipe(
    Flag.withMetavar('file'),
    Flag.withDescription(description),
  );

export const headlessRunCommand = cliCommand('run', {
  description:
    "Run one instruction, or a program, headlessly. Nobody is asked: every command, edit, tool call, plan and helper agent is approved, as under Auto-approve, even when your approval policy is Ask (`TEXRA_APPROVAL_POLICY` does not apply, and there is no `--approval-policy`). A question for you is declined, and trusting a plugin's native code is refused.",
  config: {
    ...SKILL_SOURCES_CONFIG,
    program: Argument.String('program').pipe(
      Argument.withDescription(
        'Program to run over --input files; without one, the assistant answers --instruction once',
      ),
      Argument.optional,
    ),
    input: fileFlag(
      'input',
      'Text or supported media file passed to the agent (repeatable; use `-` for text stdin; required for programs)',
    ).pipe(Flag.withAlias('i'), Flag.atLeast(0)),
    context: fileFlag(
      'context',
      'Read-only context file passed to the agent (repeatable; use `-` to read stdin)',
    ).pipe(Flag.withAlias('c'), Flag.atLeast(0)),
    model: modelFlag('Model for the agent'),
    agent: Flag.String('agent').pipe(
      Flag.withDescription(
        "With no program: a coding agent you have installed and signed in to answers instead of TeXRA's own agent, with its own tools (claude_code, codex, antigravity)",
      ),
      Flag.optional,
    ),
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
  },
  run: (context, input) =>
    runHeadlessAgent(context, {
      program: Option.getOrUndefined(input.program),
      inputFiles: [...input.input],
      contextFiles: [...input.context],
      instruction: Option.getOrElse(input.instruction, () => ''),
      instructionFile: Option.getOrUndefined(input.instructionFile),
      model: Option.getOrUndefined(input.model),
      agent: Option.getOrUndefined(input.agent),
    }),
}).pipe(
  Command.withShortDescription('Run one instruction, or a program, headlessly'),
);
