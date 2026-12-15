/**
 * The `task` tool: start a new top-level run of the calling run's session
 * on a prompt, in the caller's working directory or the one the call names,
 * configured as the calling run is unless the call gives it another system
 * text. Unlike a `subagent` call's child it
 * has no parent edge: it is a root like one a person starts, so it takes
 * messages from the person, a stop of the calling run leaves it running,
 * and its spend is its own. Nothing ties it to the run that started it:
 * that run reaches it as it reaches any run of the session, through
 * `executions`.
 */

// Third-party imports
import { runViewOf } from '@shared/session/sessionView';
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
      'The task, in plain prose, written as the person would ask it. Name the relevant files and include every constraint it must follow. The task does not see your conversation.',
  }),
  title: optionalInput(
    Schema.NonEmptyString,
    'A short title shown in the person’s task list. If omitted, a title is generated from the prompt.',
  ),
  system: optionalInput(
    Schema.NonEmptyString,
    'System prompt replacing yours, defining its role and how it works. If omitted, the task uses your system prompt.',
  ),
  working_directory: CALL_FIELDS.working_directory,
  model: CHILD_FIELDS.model,
  maxCostUsd: optionalInput(
    SpendCapUsdSchema,
    'Spend cap in USD across the task and all runs it starts. The task and its runs stop once the cap is reached.',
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
  const view = (yield* SessionViewAccess).current();
  const current = runViewOf(view, run.runId);
  const ancestor = current?.ancestors[0];
  const root = ancestor ? runViewOf(view, ancestor.id) : current;
  if (root?.takesFollowUps === false)
    return errorResult(
      'This conversation ends when its first run answers, and a task started in it would be cut off then. Use `subagent`, whose call waits for its child here.',
    );

  const unusable = yield* rejectUnusableWorkingDirectory(
    input.working_directory,
  );
  if (unusable) return unusable;
  const model = yield* childModel(call, input.model);
  if (typeof model !== 'string') return model;
  const { label, tools, toolScope } = run.config;
  const workingDirectory = input.working_directory ?? call.env.workingDirectory;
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
  description: `Start an independent task and return only its \`{ runId }\`. Replies stay in that task. Use \`subagent\` when you need the result, or \`executions\` to inspect, wait for or message a task.

The task inherits your tools and defaults to your working directory and system text, with no conversation history. It handles its own approvals and costs and continues if you stop. Start it from a conversation, outside one-shot runs, programs and background scripts.`,
  schema: TaskInputSchema,
  execute: (input: TaskInput) =>
    inRunSession((call) => taskCall(call, input)).pipe(
      Effect.withSpan('TaskTool.call'),
    ),
});
