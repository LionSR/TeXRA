/**
 * Codex tool — spin off an OpenAI Codex agent via the @openai/codex-sdk.
 *
 * Each call launches one child run. Codex can continue a goal for several
 * turns before that run delivers its result as a follow-up to the parent.
 * A call without a thread_id starts a new thread. A call that names an
 * existing thread holds its claim until the whole invocation ends.
 *
 * The Codex CLI handles its own auth (~/.codex/auth.json from `codex login`,
 * CODEX_API_KEY, config files).
 *
 * The cards a turn opens for its commands, file changes, MCP calls, other
 * tool attempts, subagent calls, thread and the turn itself are built here,
 * beside the stream that opens them.
 *
 * Requires the Codex CLI binary, gated by the availability check in
 * codexPlugin.ts.
 */

// Third-party imports
import {
  Clock,
  Effect,
  Option,
  Predicate,
  Queue,
  Ref,
  Result,
  Schema,
  Stream,
} from 'effect';

// Local imports
import {
  asToolError,
  optionalInput,
  ToolError,
  withLogChannel,
  type AgentTrace,
  type ToolEnv,
  type ToolCardHandle,
} from '@texra-ai/worldline/plugins';
import { PlanQuotas } from '@texra-ai/worldline/host';
import {
  collapseWhitespace,
  formatCompactDuration,
  getBasename,
  MESSAGE_TYPES,
  NonNegativeIntSchema,
  previewLabel,
  type McpToolOutput,
  type ToolCallStatus,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';
import { buildMcpToolName } from '@texra-ai/worldline/transcript';

// Local file imports
import { findCodexBinaryPath, openCodexClient } from './codexImport';
import { AgentCliEffortSchema, agentCliRun } from './agentCliModel';
import {
  CODEX_DEFAULT_MODEL,
  CODEX_MODEL_RULE,
  CODEX_MODELS,
} from './codexConfig';
import { CodexThreads } from './agentCliSessionStores';
import {
  agentCliTool,
  agentCliTurnRecord,
  type AgentCliTurnRecord,
  buildAgentWorkspaceOptions,
  namedThread,
  type AgentCliAccess,
  type AgentCliTurn,
} from './agentCliShared';
import type { AgentMcp } from './agentMcp';

// Local imports - UI copy
import { TOOL_STATUS } from '@ui/copy/runStatus';

// Third-party type imports (import/order places these after local imports)
import type {
  CollabToolCallItem,
  CommandExecutionItem,
  FileChangeItem,
  McpToolCallItem,
  SandboxMode,
  Thread,
  ThreadEvent,
  ThreadItem,
  ThreadOptions,
  ThreadStartedEvent,
  ToolCallItem,
} from '@openai/codex-sdk';

// ============================================================================
// Schema
// ============================================================================

const CodexInputSchema = Schema.Struct({
  prompt: Schema.String.annotate({
    description:
      'Instruction for the Codex agent. For a new session, describe the task. For a resume (thread_id set), describe the follow-up.',
  }),
  model: optionalInput(
    Schema.String,
    `OpenAI model reference, optionally with an effort suffix (e.g. '${CODEX_DEFAULT_MODEL}@high'). Current models are ${CODEX_MODELS.join(', ')}. Defaults to ${CODEX_DEFAULT_MODEL}.`,
  ),
  effort: optionalInput(
    AgentCliEffortSchema,
    "Reasoning effort. Overrides the model's @effort suffix. Unsupported levels fall back to the nearest supported level.",
  ),
  thread_id: optionalInput(
    Schema.String,
    'Continue an existing Codex thread with a follow-up instruction. Wait for the previous call on that thread to finish first. Reported token counts can include earlier calls on the thread.',
  ),
});

type CodexInput = typeof CodexInputSchema.Type;

// ============================================================================
// Cards
// ============================================================================

/** The tool's name, and the agent and driving tool its runs carry. */
const CODEX_AGENT_NAME = 'codex';

/** The tool names of the cards a Codex turn reports beside its commands and
 *  MCP calls: its file changes, its thread, the turn itself, a tool attempt
 *  without a richer item, and a call on its subagents. */
const CODEX_FILE_CHANGE_TOOL = 'codex_patch';
const CODEX_THREAD_TOOL = 'codex_thread';
const CODEX_TURN_TOOL = 'codex_turn';
const CODEX_TOOL_CALL_TOOL = 'codex_tool';
const CODEX_AGENTS_TOOL = 'codex_agents';

type CodexFileChange = FileChangeItem['changes'][number];
type CodexCommandToolLogOptions = Pick<
  CommandExecutionItem,
  'command' | 'aggregated_output' | 'exit_code' | 'status'
>;
/** The card status of a Codex item: live while it runs, then its outcome. */
function codexCardStatus(inProgress: boolean, failed: boolean): ToolCallStatus {
  if (inProgress) return 'in_progress';
  return failed ? 'failed' : 'completed';
}

/** Normalize Codex command execution events for the native bash tool card. */
function buildCodexCommandToolLog(
  options: CodexCommandToolLogOptions,
): ToolUseLog {
  const isError =
    options.status === 'failed' ||
    (options.exit_code != null && options.exit_code !== 0);
  const toolStatus = codexCardStatus(options.status === 'in_progress', isError);
  const command = options.command.trim();
  const exitInfo =
    options.exit_code == null
      ? options.status?.trim() || 'completed'
      : `exit ${options.exit_code}`;
  const output =
    options.aggregated_output.trimEnd() ||
    (toolStatus === 'in_progress' ? '' : `(${exitInfo})`);

  return {
    toolName: 'bash',
    summary: previewLabel(collapseWhitespace(command || 'command')),
    input: { command: options.command },
    ...(output && { output }),
    ...(options.exit_code != null && { exitCode: options.exit_code }),
    ...(isError && { error: `Command failed (${exitInfo})` }),
    status: toolStatus,
  };
}

/**
 * Normalize and summarize Codex file-change events for the native tool-use
 * UI, at `status` (`in_progress` while the item runs). The builder owns the
 * outcome, like the command and MCP builders: a failed patch stays `failed`
 * even when the completed item asks for `completed`.
 */
function buildCodexFileChangeToolLog(
  item: Pick<FileChangeItem, 'changes' | 'status'>,
  status: ToolCallStatus,
): ToolUseLog | null {
  const dedupedChanges: CodexFileChange[] = [];
  const seen = new Set<string>();

  for (const change of item.changes) {
    const filePath = change.path?.trim();
    const kind = change.kind;
    if (!filePath || !kind) continue;

    const key = `${kind}\u0000${filePath}`;
    if (seen.has(key)) continue;
    seen.add(key);
    dedupedChanges.push({ path: filePath, kind });
  }

  if (dedupedChanges.length === 0) {
    return null;
  }

  const patchFailed = item.status === 'failed';
  const summary =
    dedupedChanges.length === 1
      ? `${patchFailed ? 'failed ' : ''}${dedupedChanges[0].kind} ${getBasename(dedupedChanges[0].path)}`
      : `${dedupedChanges.length} file changes${patchFailed ? ' failed' : ''}`;

  return {
    toolName: CODEX_FILE_CHANGE_TOOL,
    summary,
    input: { changes: dedupedChanges, patchStatus: item.status },
    card: {
      title: 'Codex Files',
      sections: [
        ...(item.status
          ? [{ kind: 'status' as const, label: 'Status:', status: item.status }]
          : []),
        {
          kind: 'fileList',
          label: 'Files:',
          files: dedupedChanges.map(({ path, kind }) => ({ path, note: kind })),
        },
      ],
    },
    ...(patchFailed && { error: 'Patch apply failed' }),
    status: patchFailed ? 'failed' : status,
  };
}

function buildCodexMcpToolLog(item: McpToolCallItem): ToolUseLog {
  const contentBlocks = item.result?.content ?? [];
  const output: McpToolOutput = {
    status: item.status,
    ...(item.result?.structured_content !== undefined && {
      structuredContent: item.result.structured_content,
    }),
    ...(contentBlocks.length > 0 && {
      contentBlocks,
    }),
  };

  return {
    toolName: buildMcpToolName(item.server, item.tool),
    input: item.arguments,
    output,
    ...(item.error && { error: item.error.message }),
    status: codexCardStatus(item.status === 'in_progress', item.error != null),
  };
}

/**
 * A tool attempt Codex reports without a richer item; its input and output
 * are not sent. An attempt Codex never saw finish arrives only as
 * `item.started`, so its card stays open until the turn record fails it: it
 * never reads as a success.
 */
function buildCodexToolCallLog(
  item: ToolCallItem,
  completed: boolean,
): ToolUseLog {
  return {
    toolName: CODEX_TOOL_CALL_TOOL,
    summary: previewLabel(item.tool),
    input: { tool: item.tool },
    card: {
      title: 'Codex Tool',
      sections: [{ kind: 'identifier', label: 'Tool:', value: item.tool }],
    },
    status: completed ? 'completed' : 'in_progress',
  };
}

/** A call that starts, messages, waits on or closes Codex subagents. An
 *  interrupted call is a failed card whose error says so. */
function buildCodexCollabToolLog(item: CollabToolCallItem): ToolUseLog {
  const status: ToolCallStatus =
    item.status === 'interrupted' ? 'failed' : item.status;
  const agents = Object.entries(item.agents_states).map(
    ([threadId, state]) =>
      `${threadId}: ${state.status}${state.message ? ` (${collapseWhitespace(state.message)})` : ''}`,
  );
  return {
    toolName: CODEX_AGENTS_TOOL,
    summary: item.tool,
    input: {
      tool: item.tool,
      receiverThreadIds: item.receiver_thread_ids,
      ...(item.prompt !== null && { prompt: item.prompt }),
    },
    card: {
      title: 'Codex Agents',
      sections: [
        { kind: 'status', label: 'Status:', status },
        { kind: 'badges', label: 'Call:', badges: [item.tool] },
        ...(item.prompt
          ? [{ kind: 'text' as const, label: 'Prompt:', text: item.prompt }]
          : []),
        ...(agents.length > 0
          ? [
              {
                kind: 'text' as const,
                label: 'Agents:',
                text: agents.join('\n'),
              },
            ]
          : item.receiver_thread_ids.length > 0
            ? [
                {
                  kind: 'text' as const,
                  label: 'Threads:',
                  text: item.receiver_thread_ids.join('\n'),
                },
              ]
            : []),
      ],
    },
    ...(item.status === 'interrupted' && { error: 'Interrupted' }),
    ...(item.status === 'failed' && { error: `${item.tool} failed` }),
    status,
  };
}

function buildCodexThreadToolLog(event: ThreadStartedEvent): ToolUseLog {
  return {
    toolName: CODEX_THREAD_TOOL,
    summary: 'Created',
    input: { threadId: event.thread_id },
    card: {
      title: 'Codex Thread',
      sections: [
        { kind: 'identifier', label: 'Thread ID:', value: event.thread_id },
      ],
    },
    status: 'completed',
  };
}

function buildCodexTurnToolLog({
  state,
  wallTimeMs,
  error,
}: {
  state: ToolCallStatus;
  wallTimeMs?: number;
  error?: string;
}): ToolUseLog {
  const roundedMs =
    wallTimeMs == null ? undefined : Math.max(0, Math.round(wallTimeMs));
  return {
    toolName: CODEX_TURN_TOOL,
    summary: TOOL_STATUS[state].word,
    input: { state, ...(roundedMs != null && { wallTimeMs: roundedMs }) },
    card: {
      title: 'Codex Turn',
      sections: [
        { kind: 'status', label: 'State:', status: state },
        ...(roundedMs
          ? [
              {
                kind: 'text' as const,
                label: 'Duration:',
                // Whole seconds, at least 1s: the card's wall-time reading.
                text: formatCompactDuration(Math.max(1000, roundedMs)),
              },
            ]
          : []),
      ],
    },
    // A failed turn is a failed card so the progress view shows failure
    // chrome; the error message is attached when the caller has one (turn.failed
    // / stream error) but omitted for abort or an early stream end.
    ...(state === 'failed' && error && { error }),
    status: state,
  };
}

// ============================================================================
// Streamed turn
// ============================================================================

/**
 * Show one Codex thread item, at an `item.started`, `item.updated` or (with
 * `completed`) `item.completed` event. Items with a card show it from their
 * first event; the rest are logged once, when they complete.
 *
 * The switch is total over the SDK's item union, so an SDK that names a new
 * type fails to compile here. The codex binary the SDK drives may still be
 * newer and send a type the union does not name: that one is warned about
 * once per turn (`unknownTypes`) and logged as raw data.
 */
const showCodexItem = Effect.fnUntraced(function* (
  item: ThreadItem,
  completed: boolean,
  turn: AgentCliTurnRecord,
  logger: AgentTrace,
  unknownTypes: Set<string>,
) {
  switch (item.type) {
    case 'command_execution':
      yield* turn.show(item.id, buildCodexCommandToolLog(item));
      return;
    case 'file_change': {
      const log = buildCodexFileChangeToolLog(
        item,
        completed ? 'completed' : 'in_progress',
      );
      if (log) yield* turn.show(item.id, log);
      return;
    }
    case 'mcp_tool_call':
      yield* turn.show(item.id, buildCodexMcpToolLog(item));
      return;
    case 'tool_call':
      yield* turn.show(item.id, buildCodexToolCallLog(item, completed));
      return;
    case 'collab_tool_call':
      yield* turn.show(item.id, buildCodexCollabToolLog(item));
      return;
    case 'agent_message':
      if (completed) yield* turn.said(item.text);
      return;
    case 'reasoning':
      if (completed) yield* turn.thought(item.text);
      return;
    case 'web_search':
      if (completed)
        yield* logger.info('', {
          messageType: MESSAGE_TYPES.WEB_SEARCH,
          data: { query: item.query },
        });
      return;
    case 'error':
      if (!completed) return;
      if (item.severity === 'warning') yield* logger.warn(item.message);
      else yield* logger.error(item.message);
      return;
    case 'function_call_output':
      if (completed)
        yield* logger.info(`Codex received the result of ${item.name}`, {
          data: item,
        });
      return;
    case 'hook_prompt':
      if (completed)
        yield* logger.info('Codex ran a hook prompt', { data: item });
      return;
    case 'sub_agent_activity':
      if (!completed) return;
      // An interrupted subagent is a warning, not an error and not a success.
      if (item.kind === 'interrupted')
        yield* logger.warn('Codex subagent interrupted', { data: item });
      else yield* logger.info(`Codex subagent ${item.kind}`, { data: item });
      return;
    case 'todo_list':
      // Deliberately not projected: Codex's own task list has no TeXRA
      // surface since the todo tool and its UI were removed.
      return;
    default: {
      const unknown: { readonly type: string } = item satisfies never;
      if (!unknownTypes.has(unknown.type)) {
        unknownTypes.add(unknown.type);
        yield* logger.warn(
          `Codex sent an item of a type this TeXRA build does not know (${unknown.type}); it is shown as raw data.`,
        );
      }
      if (completed)
        yield* logger.info(`Codex ${unknown.type}`, { data: unknown });
    }
  }
});

// The SDK requires usage on turn.completed. Only run() makes usage nullable.
// Check the installed CLI's counts before publishing a charge.
const decodeCodexUsage = Schema.decodeUnknownResult(
  Schema.Struct({
    input_tokens: NonNegativeIntSchema,
    output_tokens: NonNegativeIntSchema,
    cached_input_tokens: Schema.optional(NonNegativeIntSchema),
    cache_write_input_tokens: Schema.optional(NonNegativeIntSchema),
    reasoning_output_tokens: Schema.optional(NonNegativeIntSchema),
  }),
);

/** What Codex says while it answers `prompt`, its child stopped when the
 *  reader stops. The SDK starts its child when the iterator is read, so that
 *  whole loop is one promise under one signal: aborting it again once the loop
 *  is over can hit the child after the SDK has removed its error listener. */
const threadEvents = (thread: Thread, prompt: string) =>
  Stream.callback<ThreadEvent, ToolError>((queue) =>
    Effect.tryPromise({
      try: async (signal) => {
        const { events } = await thread.runStreamed(prompt, { signal });
        for await (const event of events) {
          signal.throwIfAborted();
          Queue.offerUnsafe(queue, event);
        }
      },
      catch: asToolError,
    }).pipe(Queue.into(queue)),
  );

const runStreamedTurn = Effect.fn('codex.runStreamedTurn')(function* (
  thread: Thread,
  prompt: string,
  logger: AgentTrace,
) {
  const turn = yield* agentCliTurnRecord(logger);
  // The turn Codex is in, and the last one it completed.
  const active = yield* Ref.make<
    { readonly card: ToolCardHandle; readonly startedAt: number } | undefined
  >(undefined);
  const completed = yield* Ref.make<AgentCliTurn | undefined>(undefined);
  const unknownItemTypes = new Set<string>();
  const closeTurn = Effect.fnUntraced(function* (
    state: 'completed' | 'failed',
    error?: string,
  ) {
    const open = yield* Ref.getAndSet(active, undefined);
    if (!open) return;
    const wallTimeMs = (yield* Clock.currentTimeMillis) - open.startedAt;
    yield* open.card.update(() =>
      buildCodexTurnToolLog({ state, wallTimeMs, error }),
    );
  });
  yield* Effect.addFinalizer(() => closeTurn('failed'));
  const failed = (failure: string) =>
    Effect.andThen(
      closeTurn('failed', failure),
      Effect.suspend(() =>
        turn.finish({ failure, usage: null, thread: namedThread(thread.id) }),
      ),
    );

  /** Show one event, answering the result of an event that ends the
   *  invocation as a failure. */
  const onEvent = Effect.fnUntraced(function* (event: ThreadEvent) {
    switch (event.type) {
      case 'thread.started':
        yield* logger.openToolCard(buildCodexThreadToolLog(event));
        return;
      case 'turn.started':
        if (yield* Ref.get(active))
          return yield* failed(
            'Codex started a new turn before finishing the previous one.',
          );
        unknownItemTypes.clear();
        yield* Ref.set(active, {
          startedAt: yield* Clock.currentTimeMillis,
          card: yield* logger.openToolCard(
            buildCodexTurnToolLog({ state: 'in_progress' }),
          ),
        });
        return;
      case 'item.started':
      case 'item.updated':
      case 'item.completed':
        yield* showCodexItem(
          event.item,
          event.type === 'item.completed',
          turn,
          logger,
          unknownItemTypes,
        );
        return;
      case 'turn.completed': {
        if (!(yield* Ref.get(active)))
          return yield* failed('Codex completed a turn it had not started.');
        const counts = decodeCodexUsage(event.usage);
        if (Result.isFailure(counts))
          return yield* failed(
            `Invalid Codex turn usage. ${counts.failure.message}`,
          );
        const usage = counts.success;
        yield* closeTurn('completed');
        const result = yield* turn.finish({
          usage: {
            inputTokens: usage.input_tokens,
            outputTokens: usage.output_tokens,
            cost: 0, // The SDK reports no cost.
            cacheWriteTokens: usage.cache_write_input_tokens,
            reasoningTokens: usage.reasoning_output_tokens,
            cachedInputTokens: usage.cached_input_tokens,
          },
          thread: namedThread(thread.id),
        });
        yield* Ref.set(completed, result);
        return;
      }
      case 'turn.failed':
        return yield* failed(event.error.message ?? 'Codex turn failed');
      case 'error':
        return yield* failed(event.message ?? 'Codex stream error');
    }
  });

  return yield* threadEvents(thread, prompt).pipe(
    Stream.mapEffect(onEvent),
    Stream.filter(Predicate.isNotUndefined),
    Stream.runHead,
    Effect.flatMap(
      Effect.fnUntraced(function* (failure) {
        if (Option.isSome(failure)) return failure.value;
        const last = yield* Ref.get(completed);
        return last === undefined || (yield* Ref.get(active))
          ? yield* new ToolError('Codex ended before completing its turn.')
          : last;
      }),
    ),
    // Codex can emit thread.started before it creates a transcript. If
    // the stream breaks, only a completed turn establishes a new ID.
    Effect.catch((error) =>
      Effect.flatMap(Ref.get(completed), (last) =>
        last === undefined
          ? Effect.fail(error)
          : Effect.succeed({ ...last, failure: error.message }),
      ),
    ),
  );
}, Effect.scoped);

// ============================================================================
// Thread creation
// ============================================================================

const createCodexThread = Effect.fn('codex.createCodexThread')(function* (
  input: CodexInput,
  sandboxMode: SandboxMode,
  env: ToolEnv,
  mcp: AgentMcp | undefined,
) {
  const codex = yield* openCodexClient(mcp);
  const threadId = namedThread(input.thread_id);
  // Resumed threads keep their stored workspace unless the run names its
  // own working directory.
  const workspace =
    env.workingDirectory || threadId === undefined
      ? buildAgentWorkspaceOptions(env.roots.workspace, env.cwd)
      : {};
  const run = yield* agentCliRun(input, CODEX_MODEL_RULE);
  const threadOptions: ThreadOptions = {
    ...workspace,
    sandboxMode,
    // Codex cannot ask through TeXRA: the run's policy decided at launch.
    approvalPolicy: 'never',
    model: run.config.id,
    ...(run.effort && { modelReasoningEffort: run.effort }),
    skipGitRepoCheck: true as const,
  };
  // The Codex SDK's own thread constructors, which answer synchronously. One
  // that throws is a defect.
  const thread = yield* Effect.sync((): Thread =>
    threadId === undefined
      ? codex.startThread(threadOptions)
      : codex.resumeThread(threadId, threadOptions),
  );
  return { thread, run };
});

// ============================================================================
// Tool
// ============================================================================

/** Prepare a launch: the sandbox the run's approval policy grants, and the
 *  thread the turn runs on. */
const prepareLaunch = Effect.fn('codex.prepareLaunch')(function* (
  input: CodexInput,
  env: ToolEnv,
  { autoApproved, mcp }: AgentCliAccess,
) {
  // The workspace when a person approved the launch; everything when the
  // run's work is auto-approved.
  const sandboxMode: SandboxMode = autoApproved
    ? 'danger-full-access'
    : 'workspace-write';
  const { thread, run } = yield* createCodexThread(
    input,
    sandboxMode,
    env,
    mcp,
  );
  return {
    modelRef: run.config.ref,
    launchedLine: `Codex agent launched (model: ${run.config.ref}, effort: ${run.effort ?? 'none'}, sandbox: ${sandboxMode}).${run.choice.note ? ` ${run.choice.note}` : ''}`,
    turn: (logger: AgentTrace) => runStreamedTurn(thread, input.prompt, logger),
  };
});

/** The limits of the account the CLI is signed in to, asked of the CLI
 *  itself through the process's one Codex ask, which keeps its answer a
 *  minute. */
const accountQuota = Effect.gen(function* () {
  const binary = yield* findCodexBinaryPath();
  if (binary === undefined)
    return { unknown: 'The Codex CLI is not installed.' };
  return (
    (yield* PlanQuotas.use((quotas) => quotas.codexCli(binary))) ?? {
      unknown:
        'The Codex CLI named no limits: it is signed out, signed in with an API key, or did not answer in time.',
    }
  );
}).pipe(
  Effect.catchTag('VendorPackageLookupFailed', (failure) =>
    Effect.as(
      Effect.logWarning(
        `The Codex CLI could not be looked up for its limits: ${failure.message}`,
      ).pipe(
        withLogChannel(CODEX_AGENT_NAME),
        Effect.annotateLogs({ data: failure }),
      ),
      {
        unknown: `The Codex CLI could not be looked up: ${failure.message}`,
      },
    ),
  ),
);

/** Codex as a tool and as a task's own agent. */
export const codexCli = agentCliTool(
  {
    name: CODEX_AGENT_NAME,
    description:
      'Spin off an OpenAI Codex agent to perform code analysis, generation, or research. ' +
      "The agent runs the Codex CLI locally and can read files, run commands, and make edits under the Codex sandbox mode this run's approval policy sets: workspace-write when the launch was approved, full access under Auto-approve or an all-agent-work grant. " +
      'Auth is handled by the CLI itself: use `codex login` (OAuth, recommended) or set the CODEX_API_KEY env var. ' +
      'Codex may take several turns to finish a goal. ' +
      'New threads share your working directory. Resumed threads keep their stored workspace unless your run specifies a working directory.',
    schema: CodexInputSchema,
    // A resumed thread keeps its stored workspace: name none, not the wrong one.
    cwd: 'unknown',
    label: 'Codex',
    threadLabel: 'Codex thread',
    idField: 'thread_id',
    store: CodexThreads,
    resumeId: (input: CodexInput) => namedThread(input.thread_id),
    input: ({ prompt, model, thread }) => ({
      prompt,
      model,
      thread_id: thread,
    }),
    prepare: prepareLaunch,
  },
  accountQuota,
);

/** The icons of the tool's own call and of the steps of a Codex turn it
 *  reports as calls. */
export const CODEX_ICONS: Readonly<Record<string, string>> = Object.freeze({
  [CODEX_AGENT_NAME]: 'robot',
  [CODEX_FILE_CHANGE_TOOL]: 'code-compare',
  [CODEX_THREAD_TOOL]: 'comments',
  [CODEX_TURN_TOOL]: 'check-double',
  [CODEX_TOOL_CALL_TOOL]: 'wrench',
  [CODEX_AGENTS_TOOL]: 'robot',
});
