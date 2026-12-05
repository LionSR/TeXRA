/**
 * Codex tool — spin off an OpenAI Codex agent via the @openai/codex-sdk.
 *
 * Mirrors the `agent` model: every call is async, and every call is one
 * turn, run as one child run that ends with its result delivered as a
 * follow-up to the parent. Without a thread_id, a new Codex thread is
 * started. With a thread_id, the prompt continues that thread; a thread
 * whose turn is still running here refuses another until it is delivered.
 *
 * The Codex CLI handles its own auth (~/.codex/auth.json from `codex login`,
 * OPENAI_API_KEY, config files).
 *
 * The cards a turn opens for its commands, file changes, MCP calls, thread
 * and the turn itself are built here, beside the stream that opens them.
 *
 * Requires the Codex CLI binary, gated by the availability check in
 * codexPlugin.ts.
 */

// Third-party imports
import { Duration, Effect, Schema, Stream } from 'effect';

// Local imports
import { type WorkspaceRoots } from '@texra-ai/worldline';
import {
  asToolError,
  ChildRuns,
  defineTool,
  optionalInput,
  ToolContext,
  ToolError,
  withLogChannel,
  type AgentTrace,
  type ToolCardHandle,
} from '@texra-ai/worldline/plugins';
import {
  collapseWhitespace,
  getBasename,
  MESSAGE_TYPES,
  previewLabel,
  type McpToolOutput,
  type TokenUsageStats,
  type ToolCallStatus,
  type ToolCard,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';
import { buildMcpToolName } from '@texra-ai/worldline/transcript';

// Local file imports
import { buildAgentWorkspaceOptions } from './agentWorkspaceOptions';
import { openCodexClient } from './codexImport';
import { AgentCliEffortSchema } from './agentCliModel';
import { CODEX_DEFAULT_MODEL, CODEX_MODELS, codexRun } from './codexConfig';
import { CodexThreads } from './agentCliSessionStores';
import {
  agentCliTool,
  StreamedToolCards,
  type AgentCliTurn,
} from './agentCliShared';

// Third-party type imports (import/order places these after local imports)
import type {
  CommandExecutionItem,
  FileChangeItem,
  McpToolCallItem,
  RunResult,
  SandboxMode,
  Thread,
  ThreadEvent,
  ThreadItem,
  ThreadOptions,
  ThreadStartedEvent,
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
    `OpenAI model reference, optionally with an effort suffix (e.g. '${CODEX_DEFAULT_MODEL}@high'). Current ones: ${CODEX_MODELS.join(', ')}. Default: ${CODEX_DEFAULT_MODEL}.`,
  ),
  effort: optionalInput(
    AgentCliEffortSchema,
    "Reasoning effort; overrides the model's @effort suffix. A level the model or the installed Codex CLI lacks becomes the nearest one it has.",
  ),
  thread_id: optionalInput(
    Schema.String,
    'Continue an existing Codex thread with a follow-up instruction, as its next turn. A thread whose turn is still running refuses another until that turn is delivered.',
  ),
});

type CodexInput = typeof CodexInputSchema.Type;

// ============================================================================
// Cards
// ============================================================================

/** The tool's name, and the agent and driving tool its runs carry. */
const CODEX_AGENT_NAME = 'codex';

/** The tool names of the cards a Codex turn reports beside its commands and
 *  MCP calls: its file changes, its thread, and the turn itself. */
const CODEX_FILE_CHANGE_TOOL = 'codex_patch';
const CODEX_THREAD_TOOL = 'codex_thread';
const CODEX_TURN_TOOL = 'codex_turn';

/**
 * The card of a `codex` call: its prompt, and a badge when it continues an
 * existing thread.
 */
function codexCallCard(input: {
  readonly prompt: string;
  readonly thread_id?: string | null;
}): ToolCard {
  const badges = input.thread_id ? ['follow-up'] : [];
  return {
    title: CODEX_AGENT_NAME,
    sections: [
      ...(input.prompt
        ? [{ kind: 'text' as const, label: 'Prompt:', text: input.prompt }]
        : []),
      ...(badges.length > 0
        ? [{ kind: 'badges' as const, label: 'Mode:', badges }]
        : []),
    ],
  };
}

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

/** Normalize and summarize Codex file-change events for the native tool-use UI. */
function buildCodexFileChangeToolLog(
  item: Pick<FileChangeItem, 'changes' | 'status'>,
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
    status: patchFailed ? 'failed' : 'completed',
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

/** Human-readable label for a Codex turn state. */
function codexTurnSummary(state: ToolCallStatus): string {
  switch (state) {
    case 'in_progress':
      return 'Running';
    case 'failed':
      return 'Failed';
    case 'completed':
      return 'Completed';
  }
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
    summary: codexTurnSummary(state),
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
                text: Duration.format(
                  Duration.millis(
                    Math.max(1000, Math.floor(roundedMs / 1000) * 1000),
                  ),
                ),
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
 * Log a completed codex thread item that has no tool card, straight to the
 * child stream's logger. Every item type `buildCodexLiveToolLog` renders
 * (command_execution, mcp_tool_call, and a file_change carrying at
 * least one change) is already on screen by the time an item completes: the
 * `item.completed` handler calls this only when `publishCodexItemProgress`
 * reports that it rendered nothing.
 */
function logCodexItem(item: ThreadItem, logger: AgentTrace): void {
  switch (item.type) {
    case 'agent_message':
      logger.info(item.text, { messageType: MESSAGE_TYPES.MODEL_RESPONSE });
      break;
    case 'reasoning':
      logger.info(item.text, { messageType: MESSAGE_TYPES.THINKING });
      break;
    case 'web_search':
      logger.info('', {
        messageType: MESSAGE_TYPES.WEB_SEARCH,
        data: { query: item.query },
      });
      break;
    case 'error':
      logger.error(item.message);
      break;
    case 'todo_list':
      // Deliberately not projected: Codex's own task list has no TeXRA
      // surface since the todo tool and its UI were removed.
      break;
  }
}

/** Every item type this build renders: total over the SDK's union, so an SDK
 *  that names a new one fails to compile here. */
const CODEX_ITEM_TYPES: Readonly<Record<ThreadItem['type'], true>> = {
  agent_message: true,
  reasoning: true,
  command_execution: true,
  file_change: true,
  mcp_tool_call: true,
  web_search: true,
  todo_list: true,
  error: true,
};

/** The SDK types its items as a closed union, but the codex binary it drives
 *  may be newer and send a type the union does not name. */
function isKnownCodexItem(item: { readonly type: string }): item is ThreadItem {
  return Object.hasOwn(CODEX_ITEM_TYPES, item.type);
}

function buildCodexLiveToolLog(
  item: ThreadItem,
  status: ToolCallStatus,
): ToolUseLog | null {
  switch (item.type) {
    case 'command_execution':
      return buildCodexCommandToolLog(item);
    case 'file_change': {
      // The builder owns the outcome, like the command and MCP builders: a
      // failed patch stays `failed` even though `item.completed` asks for
      // `completed`. Only the live pass may hold it at `in_progress`.
      const fileLog = buildCodexFileChangeToolLog(item);
      return fileLog
        ? {
            ...fileLog,
            status: fileLog.status === 'failed' ? 'failed' : status,
          }
        : null;
    }
    case 'mcp_tool_call':
      return buildCodexMcpToolLog(item);
    default:
      return null;
  }
}

function publishCodexItemProgress(params: {
  item: ThreadItem;
  status: ToolCallStatus;
  cards: StreamedToolCards;
}): boolean {
  const { item, status, cards } = params;

  const toolLog = buildCodexLiveToolLog(item, status);
  if (!toolLog) return false;

  cards.openOrUpdate(item.id, toolLog);
  return true;
}

/** A Codex turn's spend in the one usage shape. The SDK reports no cost. */
function codexTurnUsage(usage: RunResult['usage']): TokenUsageStats | null {
  if (!usage) return null;
  const cached = usage.cached_input_tokens;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cost: 0,
    ...(cached > 0 && { cachedInputTokens: cached }),
  };
}

/** Run a single streamed turn, logging events to the child stream. The
 * `@openai/codex-sdk` event iterator is this module's foreign edge, consumed
 * as a Stream below. */
function runStreamedTurn(
  thread: Thread,
  prompt: string,
  logger: AgentTrace,
): Effect.Effect<AgentCliTurn, ToolError> {
  return Effect.clockWith((clock) =>
    Effect.flatMap(StreamedToolCards.make(logger), (itemCards) => {
      logger.info(prompt, { messageType: MESSAGE_TYPES.USER_MESSAGE });
      const responseParts: string[] = [];
      let usage: RunResult['usage'] = null;
      const unknownItemTypes = new Set<string>();

      // The live "Codex Turn" card is opened on turn.started and closed on
      // turn.completed / turn.failed with the measured wall time. The
      // `Effect.ensuring` below closes it on any other exit (stream error,
      // abort, early end), so no dead turn keeps a Running card, as the item
      // cards' scope does for them. finalizeTurnCard is a no-op once the card
      // is closed.
      let turnCard: ToolCardHandle | null = null;
      let turnStartedMs = clock.currentTimeMillisUnsafe();
      const finalizeTurnCard = (
        state: 'completed' | 'failed',
        error?: string,
      ) => {
        if (!turnCard) return;
        turnCard.update(
          buildCodexTurnToolLog({
            state,
            wallTimeMs: clock.currentTimeMillisUnsafe() - turnStartedMs,
            ...(error != null && { error }),
          }),
        );
        turnCard = null;
      };

      // A failed turn or stream error ends the run as a ToolError.
      const onEvent = (event: ThreadEvent): Effect.Effect<void, ToolError> => {
        switch (event.type) {
          case 'thread.started':
            logger.openToolCard(buildCodexThreadToolLog(event));
            break;
          case 'turn.started':
            turnStartedMs = clock.currentTimeMillisUnsafe();
            turnCard = logger.openToolCard(
              buildCodexTurnToolLog({ state: 'in_progress' }),
            );
            break;
          case 'item.started':
          case 'item.updated':
          case 'item.completed': {
            const item: { readonly type: string } = event.item;
            const completed = event.type === 'item.completed';
            if (!isKnownCodexItem(item)) {
              // A newer codex binary's item: said once, then shown as data.
              if (!unknownItemTypes.has(item.type)) {
                unknownItemTypes.add(item.type);
                logger.warn(
                  `Codex sent an item of a type this TeXRA build does not know (${item.type}); it is shown as raw data.`,
                );
              }
              if (completed) logger.info(`Codex ${item.type}`, { data: item });
              break;
            }
            const wasRenderedAsProgress = publishCodexItemProgress({
              item,
              status: completed ? 'completed' : 'in_progress',
              cards: itemCards,
            });
            if (!completed) break;
            if (!wasRenderedAsProgress) logCodexItem(item, logger);
            if (item.type === 'agent_message') responseParts.push(item.text);
            break;
          }
          case 'turn.completed':
            usage = event.usage ?? null;
            finalizeTurnCard('completed');
            break;
          case 'turn.failed':
            finalizeTurnCard('failed', event.error.message);
            return Effect.fail(
              new ToolError(event.error.message ?? 'Codex turn failed'),
            );
          case 'error':
            finalizeTurnCard('failed', event.message);
            return Effect.fail(
              new ToolError(event.message ?? 'Codex stream error'),
            );
        }
        return Effect.void;
      };

      // The SDK's process lives as long as its signal: a stop interrupts this
      // turn, and the scope's close aborts it.
      return Effect.flatMap(Effect.abortSignal, (signal) =>
        Effect.tryPromise({
          try: () => thread.runStreamed(prompt, { signal }),
          catch: asToolError,
        }),
      ).pipe(
        Effect.flatMap(({ events }) =>
          Stream.runForEach(
            Stream.fromAsyncIterable(events, asToolError),
            (e) => Effect.suspend(() => onEvent(e)),
          ),
        ),
        Effect.map((): AgentCliTurn => ({
          response: responseParts.join('\n\n'),
          usage: codexTurnUsage(usage),
          attributes: thread.id
            ? [{ name: 'thread-id', value: thread.id }]
            : [],
        })),
        Effect.ensuring(Effect.sync(() => finalizeTurnCard('failed'))),
      );
    }),
  ).pipe(Effect.scoped);
}

// ============================================================================
// Thread creation
// ============================================================================

const createCodexThread = Effect.fn('codex.createCodexThread')(function* (
  input: CodexInput,
  sandboxMode: SandboxMode,
  roots: WorkspaceRoots,
  workingDir?: string,
) {
  const { codex, codexPath } = yield* openCodexClient();
  // Resumed threads keep their stored workspace unless explicitly overridden.
  const workspace =
    workingDir || !input.thread_id
      ? buildAgentWorkspaceOptions(roots.workspace, workingDir)
      : {};
  const run = yield* codexRun(codexPath, input);
  if (run.note) {
    yield* Effect.logInfo(run.note).pipe(withLogChannel(CODEX_AGENT_NAME));
  }
  const threadOptions: ThreadOptions = {
    ...workspace,
    sandboxMode,
    // Codex cannot ask through TeXRA: the run's policy decided at launch.
    approvalPolicy: 'never',
    model: run.slug,
    ...(run.effort && { modelReasoningEffort: run.effort }),
    skipGitRepoCheck: true as const,
  };
  // The Codex SDK's own thread constructors, which answer synchronously. One
  // that throws is a defect, as the launch reads every failure here that is
  // not the tool's own.
  const thread = yield* Effect.sync((): Thread =>
    input.thread_id
      ? codex.resumeThread(input.thread_id, threadOptions)
      : codex.startThread(threadOptions),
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
) {
  // The workspace when a person approved the launch; everything when the
  // run's work is auto-approved.
  const autoApproved = yield* (yield* ChildRuns).autoApproved.pipe(
    Effect.mapError(asToolError),
  );
  const sandboxMode: SandboxMode = autoApproved
    ? 'danger-full-access'
    : 'workspace-write';
  const { roots, workingDirectory } = (yield* ToolContext).env;
  const { thread, run } = yield* createCodexThread(
    input,
    sandboxMode,
    roots,
    workingDirectory,
  ).pipe(
    Effect.catch((error) =>
      error instanceof ToolError ? Effect.fail(error) : Effect.die(error),
    ),
  );
  return {
    modelRef: run.ref,
    launchedLine: `Codex agent launched (model: ${run.ref}, effort: ${run.effort ?? 'none'}, sandbox: ${sandboxMode}).${run.note ? ` ${run.note}` : ''}`,
    turn: (logger: AgentTrace) => runStreamedTurn(thread, input.prompt, logger),
  };
});

export const CodexTool = defineTool({
  name: CODEX_AGENT_NAME,
  description:
    'Spin off an OpenAI Codex agent to perform code analysis, generation, or research. ' +
    "The agent runs the Codex CLI locally and can read files, run commands, and make edits under the Codex sandbox mode this run's approval policy sets: workspace-write when the launch was approved, full access under Auto-approve or an all-agent-work grant. " +
    'Auth is handled by the CLI itself: use `codex login` (OAuth, recommended) or set OPENAI_API_KEY env var. ' +
    'Always async: returns immediately with a run ID; each turn is delivered back as a follow-up message (including the thread_id). ' +
    'Pass thread_id on a later call to continue that thread with a follow-up instruction, one turn per call. ' +
    'It runs in the working directory of the calling agent and takes no directory argument, so parallel codex agents share that directory.',
  schema: CodexInputSchema,
  card: codexCallCard,
  command: {
    text: (input: CodexInput) => `[${CODEX_AGENT_NAME}] ${input.prompt}`,
    // A resumed thread keeps its stored workspace: name none, not the wrong one.
    cwd: 'unknown',
  },
  execute: agentCliTool({
    name: CODEX_AGENT_NAME,
    family: 'codex',
    label: 'Codex',
    threadLabel: 'Codex thread',
    idField: 'thread_id',
    store: CodexThreads,
    resumeId: (input: CodexInput) => input.thread_id ?? undefined,
    prepare: prepareLaunch,
  }),
});
