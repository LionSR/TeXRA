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
import { programLaunch } from '@agent/runtime/programRun';
import { requestApproval } from '@agent/runtime/requests';
import { stored } from '@agent/runtime/run/requestContext';
import { inRunSession } from '@agent/runtime/RunCall';
import type { RunToolCall, ScriptScope } from '@agent/runtime/RunCall';
import type { PluginToolServices } from '@tools/toolServices';
import { programRevision } from '@agent/runtime/loop/step';
import {
  AgentConfigSchema,
  type AgentConfig,
  type AgentProposalRequest,
  programGrants,
  programOf,
  programOrigin,
  PromptSectionsSchema,
  AGENT_TOOL_NAME,
  generateRunId,
  asToolError,
} from '@shared/schemas';
import { deriveToolInputPreview } from '@shared/tools/toolInputPreview';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';
import { errorResult, executed } from '@tools/core/result';
import { resolveToolPath } from '@tools/pathResolution';
import { truncateWithEllipsis } from '@utils/text/stringUtils';
import { toErrorMessage } from '@utils/errors/errorMessage';

// Local file imports
import {
  ChildReturnsSchema,
  childOutputSchema,
  countLaunch,
  reusable,
  reuseKey,
} from '@agent/runtime/delegation/agentChild';
import { awaitChild, startChild } from '@agent/runtime/delegation/childLaunch';
import { childModel } from '@agent/runtime/delegation/delegationAvailability';
import {
  CALL_FIELDS,
  CHILD_REJECTIONS,
  CHILD_TIMING,
  fileList,
  rejectUnusableWorkingDirectory,
  handedPath,
  resolveInvocationFileList,
} from '@agent/runtime/delegation/inputFields';
import { pluginAgent } from '@agent/runtime/delegation/pluginAgents';
import {
  AgentRequest,
  decideDelegation,
} from '@agent/runtime/delegation/proposalFlow';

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

/** One call, launched over its call's session. */
export const launchChildAgent = (launch: ChildLaunch) =>
  inRunSession((call) => agentCall(call, launch)).pipe(
    Effect.withSpan('AgentTool.call'),
  );

const agentCall = Effect.fn('AgentTool.agentCall')(function* (
  call: RunToolCall,
  launch: ChildLaunch,
) {
  const { run } = call;
  const script = call.script ?? undefined;
  const { runId: parentId } = run;
  const { program } = launch;
  const namedAgent = program === null && launch.agentName != null;
  const offered =
    program === null ? undefined : (yield* ScopedRef.get(run.steps))?.script;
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
      readonly revision?: string;
      readonly system: string;
      readonly tools: readonly string[];
      readonly toolScope?: AgentConfig['toolScope'];
      readonly script?: ProgramScript;
    };
    readonly files: ChildFiles;
  };
  if (launch.program !== null) {
    const { name, args } = launch.program;
    // Registration and trust alone don't say what this step offered. Only
    // the agent's own programs can be started beyond the displayed list.
    if (
      programOrigin(name) !== 'own' &&
      !offered?.programs.some((entry) => entry.name === name)
    )
      return errorResult(`Program '${name}' is not available in this step.`);
    const known = yield* Effect.result(
      programLaunch(name, args, call.env.roots),
    );
    if (Result.isFailure(known)) return errorResult(known.failure.message);
    const { script } = known.success;
    child = {
      agent: { name, system: '', tools: [], script },
      files: launch.files,
    };
  } else {
    const files: ChildFiles = {
      inputFiles: [],
      contextFiles: [],
      mediaFiles: launch.mediaFiles,
    };
    if (namedAgent) {
      const state = yield* call.state;
      const context =
        state.offeredContext === null
          ? undefined
          : stored(state, state.offeredContext, PromptSectionsSchema);
      const named = yield* Effect.result(
        pluginAgent(launch.agentName, context?.delegation?.agents ?? []),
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
  // Key by what the caller chose, including the requested model. A named
  // agent's system and tools belong to its revision: putting them in the
  // key would repeat the call instead of finding and checking its result.
  const key =
    awaited && script !== undefined
      ? yield* reuseKey(
          {
            prompt: launch.prompt,
            agent: agent.name,
            ...(!namedAgent && { system: agent.system, tools: agent.tools }),
            model: launch.model ?? null,
            schema: outputSchema ?? null,
            ...files,
            program,
            workingDirectory: launch.working_directory ?? null,
            id: launch.id ?? null,
          },
          [inputs, contexts, media].map((group) =>
            group.map(({ absolutePath }) => absolutePath),
          ),
        )
      : undefined;
  // A named agent's system and tools are already resolved. A program
  // reads its code only on a reuse hit or after approval.
  const revision =
    agent.script === undefined
      ? Effect.succeed(agent.revision)
      : programRevision(agent.script, offered).pipe(
          Effect.mapError(asToolError),
        );
  if (key !== undefined && script !== undefined) {
    const reused = yield* reusable(call, script, key, revision);
    if (reused !== null) return reused;
  }

  // A plugin's agent and a program are named for what they are unless the
  // call says otherwise; a custom agent has only the name its call gives.
  const wanted = program !== null || namedAgent ? agent.name : undefined;
  const name = yield* nameChild(parentId, launch.label?.trim() || wanted);

  const model = yield* childModel(call, launch.model);
  if (typeof model !== 'string') return model;
  const workingDirectory =
    launch.working_directory ?? call.env.workingDirectory;
  const decided = yield* decideDelegation(
    call,
    name,
    Schema.decodeUnknownSync(AgentConfigSchema)({
      // The agent it runs, which hooks match on; its name is its identity's.
      label: agent.name,
      system: agent.system,
      tools: agent.tools,
      // What an installed plugin's agent's tool list means, read with it.
      ...(agent.toolScope !== undefined && { toolScope: agent.toolScope }),
      ...(agent.script !== undefined && { script: agent.script }),
      model,
      ...(workingDirectory !== undefined && { workingDirectory }),
      instruction: launch.prompt,
      inputFiles: inputs.map(({ file }) => file),
      contextFiles: contexts.map(({ file }) => file),
      mediaFiles: media.map(({ file }) => file),
      ...(outputSchema !== undefined && { outputSchema }),
    }),
    script === undefined
      ? undefined
      : (proposal) =>
          script.shared(AgentRequest, scriptRequest(call, script, proposal)),
  );
  if ('status' in decided) return decided;
  if (script !== undefined) {
    const limited = yield* countLaunch(script, name);
    if (limited !== null) return limited;
  }

  const { grants } = decided;
  let { config } = decided;
  // After approval, hold a reusable child to the revision a later call
  // compares. Even a background launch of an installed program must run
  // the code checked against this step's trust decision.
  if (
    agent.script !== undefined &&
    (key !== undefined || programOrigin(agent.script.name) === 'installed')
  )
    config = {
      ...config,
      script: {
        ...agent.script,
        revision: yield* revision,
      },
    };
  const runId = generateRunId();
  const registration = { name, grants, maxCostUsd: launch.maxCostUsd };
  if (awaited)
    return yield* awaitChild(call, runId, config, registration, {
      timeoutMs: launch.timeoutMs,
      ...(key !== undefined && {
        reuse: { key, revision: programOf(config)?.revision ?? agent.revision },
      }),
    });
  // Its report arrives later as a follow-up, and a follow-up to it is a
  // resume with a message.
  yield* startChild(call, runId, config, registration);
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

Use \`schema\` for structured output. \`cost\` includes descendants and \`spent\` covers the calling run so far. ${CHILD_REJECTIONS} Completed results are reused for the same prompt, options and file contents. Reusing a result from a different revision of a plugin agent fails with \`StaleResult\`. Use a new \`id\` to run it again. Give identical calls in one script distinct \`id\`s.`,
    schema: AgentInputSchema,
    execute: (input: AgentInput) =>
      launchChildAgent({ ...input, program: null }),
  });
