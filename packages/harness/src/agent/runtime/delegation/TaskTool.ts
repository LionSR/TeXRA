/**
 * The `task` tool: start a new top-level run of the session on a prompt, as
 * the calling run is configured (its system text and tools). Unlike an
 * `agent` call's child it has no parent edge: it is a root like one a
 * person starts, so it takes messages from the person, its end reports to
 * nobody, a stop of the calling run leaves it running, and its spend is its
 * own. The calling run reaches it afterwards as it reaches any run of the
 * session, through `executions`.
 */

// Third-party imports
import { Effect, Schema, SubscriptionRef } from 'effect';

// Local imports
import { prepareAgentDefinition } from '@agent/runtime/AgentLaunchContext';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import { inheritedGrants } from '@shared/approvalBypassKind';
import {
  AgentConfigSchema,
  AgentProposalSchema,
  runsScript,
  TASK_TOOL_NAME,
  type AgentProposal,
} from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';
import { errorResult, executed } from '@tools/core/result';

// Local file imports
import { agentChildRunId, earlierChild } from './agentChild';
import { childModel } from './AgentTool';
import { startChildRun } from './childLaunch';
import { decideDelegation } from './proposalFlow';

const TaskInputSchema = Schema.Struct({
  prompt: Schema.NonEmptyString.annotate({
    description:
      'The task, in plain prose, written as the person would ask it. Name the files it concerns and copy every constraint it must follow: it does not see your conversation.',
  }),
  model: optionalInput(
    Schema.String,
    'Model reference, `@effort` suffix allowed (`@low` … `@max`, `@none`). Defaults to your current model when available.',
  ),
  maxCostUsd: optionalInput(
    Schema.Finite.check(Schema.isGreaterThan(0)),
    'A spend cap in USD on the task and every run it starts: once they have spent it, they are stopped.',
  ),
});
type TaskInput = typeof TaskInputSchema.Type;

/** What a `task` call resolves to in a script: the run it started. */
const TaskReturnsSchema = Schema.Struct({ runId: Schema.String });

/** What the model reads once the task `runId` exists. */
const receipt = (runId: string, lead: string) => ({
  ...executed(
    [
      lead,
      `Run ID: ${runId}`,
      'It is a top-level task of this project: the person sees it in their task list and can answer and continue it. Its result is not sent to you.',
      `To check on it: executions tool with path=/executions/${runId}; action=wait waits for it.`,
      `To ask it for something: executions tool, action=send, path=/executions/${runId}; what it then finishes is reported to you.`,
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
  // from it would be cut off there.
  if (run.entry.parent === null && run.toolPolicy.stopAfterCycle === true)
    return errorResult(
      'This run ends when it answers, and a task it started would be cut off with it. Use `agent`, whose call waits for its child here.',
    );

  // The task an earlier attempt of this call started answers it.
  const earlier = yield* earlierChild(call);
  if (earlier !== null)
    return receipt(
      earlier,
      'An earlier attempt of this call started the task.',
    );

  const model = yield* childModel(call, input.model);
  if (typeof model !== 'string') return model;
  const { label, system, tools, toolScope, workingDirectory } = run.config;
  const proposal: AgentProposal = Schema.decodeUnknownSync(AgentProposalSchema)(
    {
      label,
      system,
      tools,
      model,
      ...(workingDirectory !== undefined && { workingDirectory }),
      task: false,
      instruction: input.prompt,
      inputFiles: [],
      contextFiles: [],
      mediaFiles: [],
    },
  );
  const decided = yield* decideDelegation(call, proposal);
  if ('status' in decided) return decided;

  const { task: _t, script: _s, options: _o, ...approved } = decided.proposal;
  const config = Schema.decodeUnknownSync(AgentConfigSchema)({
    ...approved,
    ...(toolScope !== undefined && { toolScope }),
  });
  const definition = yield* prepareAgentDefinition({ config });
  const runId = agentChildRunId(call);
  // No parent edge: the task is a root, which waits for input after each
  // answer as a person's task does. With no edge to inherit through, it
  // starts with the approvals the person has given the calling run, as its
  // own; a goal's grant is not carried.
  yield* startChildRun(runId, definition, {
    identity: { kind: 'agent', agent: definition.config.label },
    grants: inheritedGrants(
      SubscriptionRef.getUnsafe((yield* SessionViewAccess).ref),
      run.runId,
    ),
    maxCostUsd: input.maxCostUsd,
  });
  return receipt(runId, `Task started on ${config.model}.`);
});

export const TaskTool: DefinedTool<TaskInput, PluginToolServices> = defineTool({
  name: TASK_TOOL_NAME,
  requiresApproval: 'inBody',
  // A resumed call finds the task its earlier attempt started.
  replay: 'safe',
  lane: 'own',
  scriptGlobal: { positional: 'prompt' },
  returns: TaskReturnsSchema,
  description: `Start a new, independent task in this project on a prompt: a top-level conversation like one the person starts, with your own system text and tools. It sees none of your conversation.

Use it for work that stands on its own and that the person will follow or continue themselves: a second line of work they asked you to open, or something that should go on after this conversation ends. Use \`agent\` for a piece of your own job whose result you need: a task's result is not sent to you.

The call returns \`{ runId }\` as soon as the task exists. The task asks the person for its own approvals, starting from the ones they have given you. Stopping you does not stop it, and its spend is not counted in yours. You can look at it, wait for it or message it with \`executions\`. It cannot be started from a one-shot run, which ends before the task could.`,
  schema: TaskInputSchema,
  execute: (input: TaskInput) =>
    inRunSession((call) => taskCall(call, input)).pipe(
      Effect.withSpan('TaskTool.call'),
    ),
});
