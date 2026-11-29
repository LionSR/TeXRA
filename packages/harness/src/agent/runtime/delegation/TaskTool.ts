/**
 * The `task` tool: start a new top-level run on a prompt, in the calling
 * run's project or in another one, configured as the calling run is unless
 * the call gives it another system text. Unlike an `agent` call's child it
 * has no parent edge: it is a root like one a person starts, so it takes
 * messages from the person, a stop of the calling run leaves it running,
 * and its spend is its own. It records the run that started it
 * (`run.start.provenance`), which hears of it only if it fails; that run
 * reaches a task of its own project as it reaches any run of the session,
 * through `executions`.
 */

// Third-party imports
import { Effect, Result, Schema } from 'effect';

// Local imports
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { rootRun } from '@agent/runtime/rootLaunch';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import {
  AgentConfigSchema,
  AgentProposalSchema,
  runsScript,
  TASK_TOOL_NAME,
  type AgentProposal,
  type RunId,
} from '@shared/schemas';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';
import { errorResult, executed } from '@tools/core/result';

// Local file imports
import { agentChildRunId, earlierChild } from './agentChild';
import { childModel } from './AgentTool';
import { OtherProjects } from './otherProjects';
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
  project: optionalInput(
    Schema.NonEmptyString,
    'The folder of another project TeXRA has opened, as an absolute path: the task starts there, under that project’s own settings and approvals. Omitted, this project.',
  ),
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

/** What the model reads once the task `runId` exists, in this project or
 *  in `project`. */
const receipt = (runId: RunId, lead: string, project: string | undefined) => ({
  ...executed(
    [
      lead,
      `Run ID: ${runId}`,
      ...(project === undefined
        ? [
            'It is a top-level task of this project: the person sees it in their task list and can answer and continue it. Its result is not sent to you; you are told only if it fails.',
            `To check on it: executions tool with path=/executions/${runId}; action=wait waits for it.`,
            `To ask it for something: executions tool, action=send, path=/executions/${runId}; what it then finishes is reported to you.`,
          ]
        : [
            `It is a top-level task of the project at ${project}: the person sees it in that project's task list and can answer and continue it there. It is not a run of this project, so its result is not sent to you and \`executions\` does not show it.`,
          ]),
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
  const project = input.project ?? undefined;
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

  // The task an earlier attempt of this call started answers it. A task
  // in another project is not in this store to be found: a call cut short
  // after it started one there starts a second.
  if (project === undefined) {
    const earlier = yield* earlierChild(call);
    if (earlier !== null)
      return receipt(
        earlier,
        'An earlier attempt of this call started the task.',
        project,
      );
  }

  const model = yield* childModel(call, input.model);
  if (typeof model !== 'string') return model;
  const { label, tools, toolScope, workingDirectory } = run.config;
  const proposal: AgentProposal = Schema.decodeUnknownSync(AgentProposalSchema)(
    {
      label,
      system: input.system ?? run.config.system,
      tools,
      model,
      // A directory of this project means nothing in another.
      ...(workingDirectory !== undefined &&
        project === undefined && { workingDirectory }),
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
  const start = {
    config,
    ...(input.title != null && { title: input.title }),
    ...(input.maxCostUsd != null && { maxCostUsd: input.maxCostUsd }),
  };
  if (project !== undefined) {
    // The other project's session starts it, under that project's policy:
    // none of this run's approvals go with it.
    const started = yield* Effect.result(
      (yield* OtherProjects)(project, {
        ...start,
        // A run with no folder is named by its storage.
        startedBy: {
          id: run.runId,
          project: call.env.roots.workspace ?? call.env.roots.storage,
        },
      }),
    );
    return Result.isFailure(started)
      ? errorResult(started.failure.message)
      : receipt(
          started.success,
          `Task started on ${config.model} in ${project}.`,
          project,
        );
  }
  const runId = agentChildRunId(call);
  // No parent edge: the task is a root, which waits for input after each
  // answer as a person's task does. With no edge to inherit through, it
  // starts with the approvals the person has given the calling run, as a
  // chat's next round does (`continues`).
  yield* rootRun({
    ...start,
    runId,
    interactive: true,
    continues: run.runId,
    startedBy: { id: run.runId },
  });
  return receipt(runId, `Task started on ${config.model}.`, project);
});

export const TaskTool: DefinedTool<TaskInput, PluginToolServices> = defineTool({
  name: TASK_TOOL_NAME,
  requiresApproval: 'inBody',
  // A resumed call finds the task its earlier attempt started.
  replay: 'safe',
  lane: 'own',
  scriptGlobal: { positional: 'prompt' },
  returns: TaskReturnsSchema,
  description: `Start a new, independent task on a prompt: a top-level conversation like one the person starts, with your tools and, unless you give it another \`system\`, your system text. It sees none of your conversation.

Use it for work that stands on its own and that the person will follow or continue themselves: a second line of work they asked you to open, or something that should go on after this conversation ends. Use \`agent\` for a piece of your own job whose result you need: a task's result is not sent to you. You are told if it fails.

The call returns \`{ runId }\` as soon as the task exists. In this project it asks the person for its own approvals, starting from the ones they have given you, and you can look at it, wait for it or message it with \`executions\`. With \`project\` it starts in another project TeXRA has opened, under that project's settings and approvals, where a host that serves several projects runs it. Stopping you does not stop a task, and its spend is not counted in yours. It cannot be started from a one-shot run, which ends before the task could.`,
  schema: TaskInputSchema,
  execute: (input: TaskInput) =>
    inRunSession((call) => taskCall(call, input)).pipe(
      Effect.withSpan('TaskTool.call'),
    ),
});
