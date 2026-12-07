/**
 * The `task` tool: start a new top-level run of the calling run's session
 * on a prompt, in the caller's working directory or the one the call names,
 * configured as the calling run is unless the call gives it another system
 * text. Unlike an `agent` call's child it
 * has no parent edge: it is a root like one a person starts, so it takes
 * messages from the person, a stop of the calling run leaves it running,
 * and its spend is its own. Nothing ties it to the run that started it:
 * that run reaches it as it reaches any run of the session, through
 * `executions`.
 */

// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { rootRun } from '@agent/runtime/rootLaunch';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import {
  AgentConfigSchema,
  AgentProposalRequestSchema,
  generateRunId,
  runsScript,
  TASK_TOOL_NAME,
  type AgentProposalRequest,
  type RunId,
  SpendCapUsdSchema,
} from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';
import { errorResult, executed } from '@tools/core/result';

// Local file imports
import { childModel } from './AgentTool';
import {
  CALL_FIELDS,
  CHILD_FIELDS,
  rejectUnusableWorkingDirectory,
} from './inputFields';
import { decideDelegation } from './proposalFlow';

const TaskInputSchema = Schema.Struct({
  prompt: Schema.NonEmptyString.annotate({
    description:
      'The task, in plain prose, written as the person would ask it. Name the files it concerns and copy every constraint it must follow: it does not see your conversation.',
  }),
  title: optionalInput(
    Schema.NonEmptyString,
    'A short title for the task, as the person’s task list shows it. Omitted, one is written from the prompt.',
  ),
  system: optionalInput(
    Schema.NonEmptyString,
    'The task’s system text, in place of yours: who it is and how it works. Omitted, it starts as you are.',
  ),
  working_directory: CALL_FIELDS.working_directory,
  model: CHILD_FIELDS.model,
  maxCostUsd: optionalInput(
    SpendCapUsdSchema,
    'A spend cap in USD on the task and every run it starts: once they have spent it, they are stopped.',
  ),
});
type TaskInput = typeof TaskInputSchema.Type;

/** What a `task` call resolves to in a script: the run it started. */
const TaskReturnsSchema = Schema.Struct({ runId: Schema.String });

/** What the model reads once the task `runId` exists. */
const receipt = (runId: RunId, model: string) => ({
  ...executed(
    [
      `Task started on ${model}.`,
      `Run ID: ${runId}`,
      'It is a top-level task of this project: the person sees it in their task list and can answer and continue it. Its result is not sent to you.',
      `To check on it: executions tool with path=/executions/${runId}; action=wait waits for it.`,
      `To ask it for something: executions tool, action=send, path=/executions/${runId}. Its answer is not sent to you either: it stays open for the person after each answer, so wait for it with action=wait and read the answer there.`,
    ].join('\n'),
    'Started a task',
  ),
  value: { runId },
});

const taskCall = Effect.fn('TaskTool.taskCall')(function* (
  call: RunToolCall,
  input: TaskInput,
) {
  const { run } = call;
  // The task is the calling run again on a new prompt, and a script's run
  // has no system text or tools of its own to start one with.
  if (runsScript(run.config))
    return errorResult(
      'A script’s own run starts no task: call `task` from the conversation that runs the script.',
    );
  // A root launched to run once ends with its process, and a task started
  // under it, by the root or by a run it started, would be cut off there.
  const { runs } = (yield* SessionViewAccess).current();
  const root = runs.get(runs.get(run.runId)?.ancestors[0]?.id ?? run.runId);
  if (root?.takesFollowUps === false)
    return errorResult(
      'This conversation ends when its first run answers, and a task started in it would be cut off then. Use `agent`, whose call waits for its child here.',
    );

  const unusable = yield* rejectUnusableWorkingDirectory(
    input.working_directory,
  );
  if (unusable) return unusable;
  const model = yield* childModel(call, input.model);
  if (typeof model !== 'string') return model;
  const { label, tools, toolScope } = run.config;
  const workingDirectory =
    input.working_directory ?? run.config.workingDirectory;
  const proposal: AgentProposalRequest = Schema.decodeUnknownSync(
    AgentProposalRequestSchema,
  )({
    label,
    system: input.system ?? run.config.system,
    tools,
    model,
    ...(workingDirectory !== undefined && { workingDirectory }),
    task: false,
    instruction: input.prompt,
    inputFiles: [],
    contextFiles: [],
    mediaFiles: [],
  });
  const decided = yield* decideDelegation(call, proposal);
  if ('status' in decided) return decided;

  const { task: _t, script: _s, options: _o, ...approved } = decided.proposal;
  const config = Schema.decodeUnknownSync(AgentConfigSchema)({
    ...approved,
    ...(toolScope !== undefined && { toolScope }),
  });
  const runId = generateRunId();
  // No parent edge: the task is a root, which waits for input after each
  // answer as a person's task does. With no edge to inherit through, it
  // starts with the approvals the person has given the calling run, as a
  // chat's next round does (`continues`).
  yield* rootRun({
    config,
    ...(input.title != null && { title: input.title }),
    ...(input.maxCostUsd != null && { maxCostUsd: input.maxCostUsd }),
    runId,
    interactive: true,
    continues: run.runId,
  });
  return receipt(runId, config.model);
});

export const TaskTool: DefinedTool<TaskInput, PluginToolServices> = defineTool({
  name: TASK_TOOL_NAME,
  requiresApproval: 'inBody',
  // Not replayed: a call cut short after its task started has an unknown
  // outcome, and running it again would start a second task.
  lane: 'own',
  scriptGlobal: { positional: 'prompt' },
  returns: TaskReturnsSchema,
  description: `Start a new, independent task on a prompt: a top-level conversation like one the person starts, with your tools and, unless you give it another \`system\`, your system text. It sees none of your conversation.

Use it for work that stands on its own and that the person will follow or continue themselves: a second line of work they asked you to open, or something that should go on after this conversation ends. Use \`agent\` for a piece of your own job whose result you need: a task's result is not sent to you.

The call returns \`{ runId }\` as soon as the task exists. It is a task of this project, in your working directory unless you give it another: it asks the person for its own approvals, starting from the ones they have given you, and you can look at it, wait for it or message it with \`executions\`. For a task under another folder's own history and settings, run \`texra tasks start --cwd <folder> --instruction <prompt>\` with your shell instead. Stopping you does not stop a task, and its spend is not counted in yours. It cannot be started from a one-shot run, which ends before the task could.`,
  schema: TaskInputSchema,
  execute: (input: TaskInput) =>
    inRunSession((call) => taskCall(call, input)).pipe(
      Effect.withSpan('TaskTool.call'),
    ),
});
