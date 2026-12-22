/**
 * The `subagent` tool: run a child of the calling run on a prompt, with the
 * system text and tools the call gives it (or an installed plugin's agent,
 * by name). `launchChildAgent` is the launch it shares
 * with the `program` tool (`./ProgramTool`), which opens the same child on
 * a registered program. A script's `subagent` calls share one approval request
 * showing its source; a direct call proposes itself. A completed awaited
 * call is reused by a later call with the same key in the same run or a
 * background script run of it (`agentChild.ts`). When a call waits and what
 * it returns is in the tool's description.
 */

// Third-party imports
import { Effect, Result, Schema, ScopedRef } from 'effect';

// Local imports
import { nameChild } from '@agent/runtime/agentNames';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { programLaunch } from '@agent/runtime/programRun';
import { unfinishedChildMessage } from '@agent/runtime/childDelivery';
import { readRunReport } from '@agent/storage/runOwnership';
import { requestApproval } from '@agent/runtime/requests';
import { inRunSession } from '@agent/runtime/RunCall';
import type { RunToolCall, ScriptScope } from '@agent/runtime/RunCall';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import { programRevision } from '@agent/runtime/loop/step';
import {
  AgentConfigSchema,
  type AgentConfig,
  AgentProposalRequestSchema,
  type AgentProposalRequest,
  programGrants,
  RUN_OUTCOME,
  AGENT_TOOL_NAME,
  generateRunId,
  SKIPPED_RESULT_NAME,
  ToolError,
} from '@shared/schemas';
import { childOf } from '@shared/session/runFacts';
import { SessionViewAccess } from '@shared/session/runHistory';
import { requireRun } from '@shared/session/sessionView';
import { deriveToolInputPreview } from '@shared/tools/toolInputPreview';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';
import { errorResult, executed } from '@tools/core/result';
import { resolveToolPath } from '@tools/pathResolution';
import { sha256 } from '@utils/core/idHash';
import { truncateWithEllipsis } from '@utils/text/stringUtils';
import { toErrorMessage } from '@utils/errors/errorMessage';

// Local file imports
import {
  ChildReturnsSchema,
  childOutputSchema,
  countLaunch,
  failedResult,
  fingerprint,
  printSubagentProgress,
  reusable,
  withinTime,
} from './agentChild';
import { selectAvailableDelegationModel } from './delegationAvailability';
import {
  executeSubagentInBand,
  childLaunch,
  type ChildRunEnd,
} from './childLaunch';
import {
  CALL_FIELDS,
  CHILD_REJECTIONS,
  CHILD_TIMING,
  fileList,
  rejectUnusableWorkingDirectory,
  handedPath,
  resolveInvocationFileList,
} from './inputFields';
import { pluginAgent } from './pluginAgents';
import {
  AgentRequest,
  decideDelegation,
  delegatedChildGrants,
} from './proposalFlow';

/** The fields that name what a `subagent` call runs. */
const LAUNCH_FIELDS = {
  prompt: Schema.NonEmptyString.annotate({
    description:
      'The task in plain prose. Name the files it concerns and include every constraint the agent must follow because it cannot see your conversation.',
  }),
  schema: optionalInput(
    Schema.Record(Schema.String, Schema.Unknown),
    'A JSON Schema object. The agent finishes by submitting a matching value, returned as `structured`.',
  ),
  mediaFiles: fileList(
    'Images, figures, PDFs or audio attached to the prompt.',
  ),
};

// A provider may fill unused fields with null. Reject a mixed launch
// instead of silently ignoring instructions meant for a plugin agent.
const AgentInputSchema = Schema.Union([
  Schema.Struct({
    ...LAUNCH_FIELDS,
    system: Schema.NonEmptyString.annotate({
      description:
        'Required role and rules for a custom agent. Omit or set to null when using `agentName`.',
    }),
    tools: optionalInput(
      Schema.Array(Schema.NonEmptyString),
      'Custom agent tools (default none). Use `mcp__<server>__*` for all tools on a server. Omit or set to null for plugin agents.',
    ),
    agentName: Schema.optional(Schema.Null),
    ...CALL_FIELDS,
  }),
  Schema.Struct({
    ...LAUNCH_FIELDS,
    agentName: Schema.NonEmptyString.annotate({
      description:
        'Required when `system` is absent or null. Choose a listed plugin agent (`<plugin>:<name>`). Omit or set to null for custom agents.',
    }),
    system: Schema.optional(Schema.Null),
    tools: Schema.optional(Schema.Null),
    ...CALL_FIELDS,
  }),
]);
type AgentInput = typeof AgentInputSchema.Type;

/**
 * One child launch as the shared core runs it: the fields of its call
 * (`CALL_FIELDS`), its prompt and what the child is. A chat
 * (`program: null`) is a `subagent` call's input; a program's child is a run
 * named for the registered program `name`, works over `files` and is
 * called with `args`, which its proposal shows as its options.
 */
type ChildLaunch =
  | (AgentInput & { readonly program: null })
  | (Schema.Struct.Type<typeof CALL_FIELDS> & {
      readonly prompt: string;
      readonly program: {
        readonly name: string;
        readonly args: Readonly<Record<string, Schema.Json>>;
      };
      readonly files: ChildFiles;
    });

/** What a program's run is opened on (`AgentConfig.script`). */
type ProgramScript = Extract<AgentConfig['script'], { kind: 'program' }>;

/** The three lists of files a child is handed. */
type ChildFiles = {
  readonly inputFiles: readonly string[];
  readonly contextFiles: readonly string[];
  readonly mediaFiles: readonly string[];
};

/**
 * One request shared by a script's `subagent` calls: the first call to ask
 * opens it showing the script's source and calls, and every other call of
 * the script takes its answer (`ScriptScope.shared`), for as long as the
 * script runs here.
 */
const scriptRequest = Effect.fn('AgentTool.scriptRequest')(function* (
  call: RunToolCall,
  script: ScriptScope,
  proposal: AgentProposalRequest,
) {
  const calls = yield* script.calls;
  return yield* requestApproval(call, {
    kind: 'proposal',
    data: {
      ...proposal,
      script: {
        title: script.title,
        source: script.source,
        calls: calls.map(({ toolName, input }) => ({
          toolName,
          // A tool the preview does not know shows its arguments.
          preview:
            deriveToolInputPreview(toolName, input) ||
            truncateWithEllipsis(JSON.stringify(input) ?? '', 200),
        })),
      },
    },
  });
});

/** What an ended child becomes for its call: the report its end stored,
 *  the envelope its parent's model reads (a program's read through its
 *  registered result), or the error a script's `await` throws for it. A
 *  completed child's result carries what a later call may reuse it under
 *  (`reusable`): its key and, for a program, the revision the child ran. */
export const childResult = Effect.fn('AgentTool.childResult')(function* (
  call: RunToolCall,
  agentName: string,
  { runId, result }: ChildRunEnd,
  reuse: { readonly key: string; readonly revision?: string } | undefined,
) {
  const views = yield* SessionViewAccess;
  const view = yield* views.latest;
  const facts = views.record(runId) ?? null;
  if (result.outcome !== RUN_OUTCOME.COMPLETED) {
    const message = yield* unfinishedChildMessage(
      runId,
      agentName,
      result,
      facts?.stop?.reason,
    );
    if (message === null)
      return errorResult(
        `The agent run ${runId} for '${agentName}' was stopped, so this call was skipped.`,
        {
          name: SKIPPED_RESULT_NAME,
          summary: `Skipped '${agentName}'`,
        },
      );
    return result.outcome === RUN_OUTCOME.CANCELLED
      ? errorResult(message, {
          name: 'BudgetExceeded',
          summary: `'${agentName}' reached its cap`,
        })
      : errorResult(message, {
          name: 'AgentFailed',
          summary: `'${agentName}' failed`,
        });
  }
  // A child's end commits its report with its `run.end`: a completed child
  // with none is a defect.
  const report = yield* readRunReport(facts);
  if (report === null)
    return yield* Effect.die(
      new Error(`The agent run ${runId} completed without a report.`),
    );
  return {
    ...executed(report, `'${agentName}' finished`),
    value: {
      ...result.output,
      runId,
      outcome: result.outcome,
      cost: requireRun(view, runId).treeUsage.cost,
      spent: requireRun(view, call.run.runId).treeUsage.cost,
    },
    ...(reuse !== undefined && {
      reuseKey: reuse.key,
      ...(reuse.revision !== undefined && { revision: reuse.revision }),
    }),
  };
});

/** One call, launched over its call's session. */
export const launchChildAgent = (launch: ChildLaunch) =>
  inRunSession((call) => agentCall(call, launch)).pipe(
    Effect.withSpan('AgentTool.call'),
  );

/**
 * The model a child of `call` runs on: the one its call names, else the
 * calling run's, else the first available, checked against the models that
 * can run now. A model the call names that cannot is the call's error,
 * which a script may catch.
 */
export const childModel = Effect.fn('AgentTool.childModel')(function* (
  call: RunToolCall,
  requested: string | null | undefined,
) {
  const { run } = call;
  const selected = yield* Effect.result(
    selectAvailableDelegationModel({
      requestedModel: requested,
      parentModel: (yield* ScopedRef.get(run.model)).modelId,
      settings: call.env.roots,
    }),
  );
  if (Result.isFailure(selected))
    return errorResult(toErrorMessage(selected.failure), {
      name: 'ModelUnavailable',
    });
  if (selected.success._tag === 'Fallback')
    run.logger.warn(selected.success.notice);
  return selected.success.model;
});

/** The revision a program's child would run now (`programRevision`): what
 *  the child of a result a call reuses must have run, and what a child a
 *  later call may reuse is held to. */
const revisionNow = (script: ProgramScript) =>
  programRevision({ script }).pipe(
    Effect.mapError(
      (error) =>
        new ToolError(
          `The modules of '${script.name}' could not be read: ${error.message}`,
          { cause: error },
        ),
    ),
  );

const agentCall = Effect.fn('AgentTool.agentCall')(function* (
  call: RunToolCall,
  launch: ChildLaunch,
) {
  const { run } = call;
  const script = call.script ?? undefined;
  const { runId: parentId } = run;
  const { program } = launch;
  // What the child is, decided once, the one place a chat and a program
  // differ in it. A program's child is the program's own run, named for it,
  // over the program's three lists; a name no plugin registers fails here,
  // before anyone is asked to approve it. A chat's is what the call wrote,
  // or an installed plugin's agent read now, so the child's config holds
  // its system text and tools and a resume reads no file; its files are the
  // media on its prompt.
  let child: {
    readonly agent: {
      readonly name: string;
      readonly system: string;
      readonly tools: readonly string[];
      readonly toolScope?: AgentConfig['toolScope'];
    };
    readonly files: ChildFiles;
  };
  if (launch.program !== null) {
    const { name, args } = launch.program;
    const known = yield* Effect.result(
      programLaunch(name, args, call.env.roots),
    );
    if (Result.isFailure(known)) return errorResult(known.failure.message);
    child = { agent: { name, system: '', tools: [] }, files: launch.files };
  } else {
    const files: ChildFiles = {
      inputFiles: [],
      contextFiles: [],
      mediaFiles: launch.mediaFiles,
    };
    if (launch.agentName != null) {
      const named = yield* Effect.result(
        pluginAgent(launch.agentName, call.env.roots),
      );
      if (Result.isFailure(named)) return errorResult(named.failure.message);
      child = { agent: named.success, files };
    } else
      child = {
        agent: {
          name: launch.label?.trim() || 'agent',
          system: launch.system,
          tools: launch.tools ?? [],
        },
        files,
      };
  }
  const { agent, files } = child;
  const unusable = yield* rejectUnusableWorkingDirectory(
    launch.working_directory,
  );
  if (unusable) return unusable;
  const outputSchema = yield* childOutputSchema(
    launch.program === null ? launch.schema : null,
  );
  // The call's files, the program's file arguments among them, each read
  // against the directory the call works in, as its file tools read a path:
  // a run-storage file must be this run's own; a listed program's files pass
  // unchecked, those of a program read from a file are checked like a
  // model's.
  const verbatim = programGrants(run.config).appAuthored;
  const resolved = yield* Effect.result(
    Effect.all(
      [
        ['Input file', files.inputFiles] as const,
        ['Context file', files.contextFiles] as const,
        ['Media file', files.mediaFiles] as const,
      ].map(([label, list]) =>
        verbatim
          ? Effect.forEach(list, (file) =>
              Effect.map(resolveToolPath(call.env, file), (path) => ({
                file: handedPath(call.env, launch.working_directory, path),
                absolutePath: path.absolute,
              })),
            )
          : resolveInvocationFileList(
              call.env,
              launch.working_directory,
              parentId,
              label,
              list,
            ),
      ),
      { concurrency: 'unbounded' },
    ),
  );
  if (Result.isFailure(resolved))
    return errorResult(toErrorMessage(resolved.failure));
  const [inputs = [], contexts = [], media = []] = resolved.success;
  const contextFiles = contexts.map(({ file }) => file);

  // Awaited in a script unless sent to the background, and always in a
  // one-shot run, which has no later turn for a follow-up to reach.
  const awaited =
    !call.canReceiveReplies ||
    (script !== undefined && launch.run_in_background !== true);
  // A time limit is how long a call waits: a background child has no such
  // call, and a limit nothing enforces is rejected. Its spend cap is the
  // run's own and holds either way.
  if (!awaited && launch.timeoutMs != null)
    return errorResult(
      '`timeoutMs` limits how long a call waits for its child, and this call runs in the background. Call it from a script without `run_in_background: true`, or drop the limit; `maxCostUsd` holds for a background child too.',
    );
  // A completed call with the same prompt, options and file bytes is reused.
  // The requested model, not the one availability resolves to, so a reuse
  // does not depend on which credentials are configured now. The call's
  // limits are no part of it: a completed result answers the call under
  // any of them, and reusing it spends nothing.
  const key =
    awaited && script !== undefined
      ? sha256({
          prompt: launch.prompt,
          agent: agent.name,
          system: agent.system,
          tools: agent.tools,
          model: launch.model ?? null,
          schema: outputSchema ?? null,
          ...files,
          program,
          workingDirectory: launch.working_directory ?? null,
          id: launch.id ?? null,
          files: yield* fingerprint(
            [inputs, contexts, media].map((group) =>
              group.map(({ absolutePath }) => absolutePath),
            ),
          ),
        })
      : undefined;
  if (key !== undefined && script !== undefined) {
    const reused = yield* reusable(
      call,
      script,
      key,
      program === null
        ? Effect.undefined
        : revisionNow({ kind: 'program', ...program }),
    );
    if (reused !== null) return reused;
  }

  // A plugin's agent and a program are named for what they are unless the
  // call says otherwise; a custom agent has only the name its call gives.
  const wanted =
    program === null && launch.agentName == null ? undefined : agent.name;
  const name = yield* nameChild(parentId, launch.label?.trim() || wanted);
  const notify = printSubagentProgress(name, call.emit);

  const model = yield* childModel(call, launch.model);
  if (typeof model !== 'string') return model;
  const workingDirectory =
    launch.working_directory ?? call.env.workingDirectory;
  const proposal: AgentProposalRequest = Schema.decodeUnknownSync(
    AgentProposalRequestSchema,
  )({
    label: name,
    system: agent.system,
    tools: agent.tools,
    model,
    ...(workingDirectory !== undefined && { workingDirectory }),
    task: program !== null,
    instruction: launch.prompt,
    inputFiles: inputs.map(({ file }) => file),
    contextFiles,
    mediaFiles: media.map(({ file }) => file),
    // The arguments, shown as the proposal's options.
    ...(program !== null && { options: program.args }),
  });

  const decided = yield* decideDelegation(
    call,
    proposal,
    script === undefined
      ? undefined
      : script.shared(AgentRequest, scriptRequest(call, script, proposal)),
  );
  if ('status' in decided) return decided;
  if (script !== undefined) {
    const limited = yield* countLaunch(script, name);
    if (limited !== null) return limited;
  }

  // The asking script's `script`; the child's (with its arguments) is set
  // below; the options are the program's arguments, shown for approval.
  const { task: _t, script: _s, options: _o, ...approved } = decided.proposal;
  // A program's run is the program's own, whatever agent an approval named.
  // A program read from a file can be gone since the check above (its
  // plugin disabled or its file changed while the approval waited).
  const relaunched =
    program === null
      ? null
      : yield* Effect.result(
          programLaunch(program.name, program.args, call.env.roots),
        );
  if (relaunched !== null && Result.isFailure(relaunched))
    return errorResult(relaunched.failure.message);
  const programConfig = relaunched?.success ?? null;
  // A child whose result a later call may reuse runs the revision that
  // call compares, or fails.
  const ran =
    key === undefined || programConfig === null
      ? undefined
      : yield* revisionNow(programConfig.script);
  const grants = delegatedChildGrants(decided.childApproval);
  const config = Schema.decodeUnknownSync(AgentConfigSchema)({
    ...approved,
    // The agent it runs, which hooks match on; its name is its identity's.
    label: agent.name,
    ...(outputSchema !== undefined && { outputSchema }),
    // What an installed plugin's agent's tool list means, read with it.
    ...(agent.toolScope !== undefined && { toolScope: agent.toolScope }),
    ...programConfig,
    ...(programConfig !== null &&
      ran !== undefined && {
        script: { ...programConfig.script, revision: ran },
      }),
  });
  const runId = generateRunId();
  const registration = { name, grants, maxCostUsd: launch.maxCostUsd };
  if (!awaited) {
    // Its report arrives later as a follow-up, and a follow-up to it is a
    // resume with a message. It registers with its opening, which commits
    // here, so the receipt names a child that exists and a launch that
    // fails before it fails the call.
    const opening = childLaunch(runId, config, {
      ...registration,
      parent: childOf(call, false),
    });
    yield* (yield* RunRegistry).start(runId, opening, call.run.runId);
    // The model the delegation proposed, which an approval may have changed.
    const shownModel =
      config.model === model
        ? config.model
        : `${config.model} (overridden from ${model})`;
    return {
      ...executed(
        [
          `Subagent '${name}' launched. Result will be delivered automatically as a follow-up message when complete.`,
          `Run ID: ${runId}`,
          `Model: ${shownModel}.`,
          `To check progress: executions tool with path=/executions/${runId}; action=wait waits for it.`,
          `To send follow-up instructions once it has reported: executions tool, action=send, path=/executions/${runId}; it continues from where it ended and reports again.`,
        ].join('\n'),
        `Launched '${name}' (async)`,
      ),
      // What a script's `await` gets for a child sent to the background.
      value: { runId },
    };
  }
  const launched = yield* Effect.result(
    withinTime(
      launch.timeoutMs,
      executeSubagentInBand(call, runId, config, registration, notify),
    ),
  );
  return Result.isFailure(launched)
    ? failedResult(name, launched.failure)
    : yield* childResult(
        call,
        name,
        launched.success,
        key === undefined ? undefined : { key, revision: ran },
      );
});

export const AgentTool: DefinedTool<AgentInput, PluginToolServices> =
  defineTool({
    name: AGENT_TOOL_NAME,
    requiresApproval: 'inBody',
    // A script's calls run beside each other, held to the child-run budget.
    lane: 'own',
    scriptGlobal: { positional: 'prompt' },
    // A script awaits the child's envelope, or `{ runId }` in the background.
    returns: ChildReturnsSchema,
    description: `Give each child a \`prompt\` and either \`system\` or a listed plugin's \`agentName\`. Include all task constraints in the prompt because the child cannot see your conversation. For a custom agent, set its role in \`system\` and grant \`tools\` as needed (default none). A plugin supplies both fields. Omit them or set them to null.

In a script, \`await subagent("Check notes.md", { system: "Review the argument.", tools: ["read_file"] })\` waits for the result. ${CHILD_TIMING}

Use \`schema\` for structured output. \`cost\` includes descendants and \`spent\` covers the calling run so far. ${CHILD_REJECTIONS} Completed results are reused for the same prompt, options and file contents. Give identical calls in one script distinct \`id\`s.`,
    schema: AgentInputSchema,
    execute: (input: AgentInput) =>
      launchChildAgent({ ...input, program: null }),
  });
