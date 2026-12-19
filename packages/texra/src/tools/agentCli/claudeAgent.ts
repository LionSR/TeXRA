/**
 * Claude Code CLI tool — spin off a Claude Code agent via @anthropic-ai/claude-agent-sdk.
 *
 * Each call runs one Claude Code turn in a child run and delivers its
 * result as a follow-up to the parent. Without a session_id, a new Claude Code
 * session is started. With a session_id, the prompt continues that session
 * through the SDK's `resume:` option. With fork_session, it instead starts
 * a new session from the selected session's state.
 *
 * Authentication: the SDK spawns the Claude Code CLI as a subprocess, which
 * picks up whichever auth the user has configured:
 *   - ANTHROPIC_API_KEY env var (or the Anthropic key TeXRA stores)
 *   - CLAUDE_CODE_OAUTH_TOKEN env var (long-lived OAuth token from
 *     `claude setup-token`)
 *   - OAuth session from `claude login` (Pro/Max subscription)
 *   - Bedrock / Vertex (configured via CLI/env vars)
 *
 * Requires the native `claude` CLI, checked in claudeAgentPlugin.ts.
 */

// Third-party imports
import {
  Effect,
  Number as Num,
  Predicate,
  Result,
  Schema,
  type Scope,
  Stream,
} from 'effect';

// Local imports
import {
  isClaudeCodeModel,
  type ModelConfig,
  type ModelRef,
  ReasoningEffort,
} from '@texra-ai/llm';
import {
  asToolError,
  GlobalValues,
  optionalInput,
  ToolError,
  withLogChannel,
  type AgentTrace,
  type CurrentValues,
  type ToolEnv,
  type ValueFamily,
} from '@texra-ai/worldline/plugins';
import {
  cacheReadSplit,
  collapseWhitespace,
  previewLabel,
  type TokenUsageStats,
  type ToolCallStatus,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

// Local file imports
import { ClaudeBackgroundTaskTracker } from './claudeAgentBackgroundTasks';
import {
  importClaudeAgentSdk,
  findClaudeBinaryPath,
} from './claudeAgentImport';
import { buildClaudeAgentEnv } from './claudeAgentConfig';
import { ClaudeAgentSessions } from './agentCliSessionStores';
import {
  agentCliTool,
  AgentCliTurnRecord,
  buildAgentWorkspaceOptions,
  type AgentCliTurn,
} from './agentCliShared';
import {
  AgentCliEffortSchema,
  agentCliModelOptions,
  agentCliReasoning,
  listedAgentCliModels,
  selectAgentCliModel,
  type AgentCliEffort,
  type AgentCliModelRule,
} from './agentCliModel';

// Third-party type imports (import/order places these after local imports)
import type {
  EffortLevel,
  Options as ClaudeAgentSdkOptions,
  PermissionMode,
  SDKAssistantMessage,
  SDKMessage,
  SDKResultMessage,
  SDKUserMessage,
  ThinkingConfig,
} from '@anthropic-ai/claude-agent-sdk';

// ============================================================================
// Model and effort
// ============================================================================

/**
 * Compile-time guard: the agent CLI effort vocabulary
 * (`AgentCliEffortSchema`) and the SDK's `EffortLevel` union must stay
 * synchronized in both directions. If the SDK
 * adds or removes an effort level, this line produces a type error so
 * `AgentCliEffortSchema` and the SDK type are reviewed together.
 */
type _AssertExact<T extends true> = T;
type _IsExact<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : false
  : false;

type _EffortLevelsAligned = _AssertExact<
  _IsExact<EffortLevel, `${AgentCliEffort}`>
>;

const CLAUDE_AGENT_NAME = 'claude_code';

const CLAUDE_CODE_MODEL_RULE: AgentCliModelRule = {
  cli: 'Claude Code',
  eligible: isClaudeCodeModel,
  requirement: 'a non-retired Anthropic model',
};

/** The current models the `claude_code` tool's `model` input lists. */
const CLAUDE_AGENT_MODELS = listedAgentCliModels(CLAUDE_CODE_MODEL_RULE);

/** The models a person picks from for a Claude Code launch. The CLI also
 *  takes "no thinking", which is not an effort level it is sent. */
export const claudeAgentModelOptions = Effect.sync(() =>
  agentCliModelOptions(
    CLAUDE_AGENT_MODELS,
    (_, level) =>
      Schema.is(AgentCliEffortSchema)(level) || level === ReasoningEffort.NONE,
  ),
);

/** The model a Claude Code call runs when it names none. */
export const CLAUDE_AGENT_DEFAULT_MODEL: ModelRef =
  'anthropic/claude-sonnet-5-5';

/** What one Claude Code session runs: the SDK's model, effort and thinking. */
interface ClaudeCodeRun {
  /** The model's llm-zoo reference, the run's model label. */
  readonly ref: string;
  /** The API model ID the SDK takes. */
  readonly model: string;
  readonly effort: EffortLevel | undefined;
  readonly thinking: ThinkingConfig | undefined;
  /** Why the effort differs from the one asked for, for the run's log. */
  readonly note: string | undefined;
}

/** Thinking off says so; a budget-sized model keeps Claude Code's default; otherwise adaptive. */
function claudeCodeThinking(
  thinking: boolean,
  config: Pick<ModelConfig, 'reasoning'>,
): ThinkingConfig | undefined {
  if (!thinking) return { type: 'disabled' };
  if (config.reasoning?.budget === true) return undefined;
  return { type: 'adaptive' };
}

/**
 * The run a Claude Code call asks for: its model string
 * (`anthropic/<id>[@effort]`, else the default) and its own effort, through
 * the reasoning policy; a snapped effort's note goes to the log. Adaptive
 * thinking is sent when the model thinks on this request and sizes thinking
 * adaptively; a budget-sized model (e.g. Haiku 4.5) rejects `adaptive`, so
 * it keeps Claude Code's own default. A request with thinking off (`@none`)
 * says so. Fails with a `ToolError` for a model Claude Code cannot run.
 */
const readClaudeCodeRun = Effect.fn('claudeAgent.readClaudeCodeRun')(
  function* (input: {
    readonly model?: string | null;
    readonly effort?: AgentCliEffort | null;
  }): Effect.fn.Return<ClaudeCodeRun, ToolError> {
    const selection = yield* selectAgentCliModel(
      input.model ?? CLAUDE_AGENT_DEFAULT_MODEL,
      CLAUDE_CODE_MODEL_RULE,
    );
    const { config } = selection;
    const resolved = yield* agentCliReasoning(
      selection,
      input.effort ?? undefined,
    );
    const { note } = resolved.choice;
    if (note) {
      yield* Effect.logInfo(note).pipe(withLogChannel(CLAUDE_AGENT_NAME));
    }
    return {
      ref: config.ref,
      model: config.id,
      effort: resolved.effort,
      thinking: claudeCodeThinking(resolved.choice.thinking, config),
      note,
    };
  },
);

// ============================================================================
// Schema
// ============================================================================

const ClaudeAgentInputSchema = Schema.Struct({
  prompt: Schema.String.annotate({
    description:
      'Instruction for the Claude Code agent. For a new session, describe the task. For a resume (session_id set), describe the follow-up.',
  }),
  model: optionalInput(
    Schema.String,
    `Claude model reference, optionally with an effort suffix (e.g. 'anthropic/claude-opus-5-5' or 'anthropic/claude-opus-5-5@high'). Accepts any non-retired Anthropic model, currently ${CLAUDE_AGENT_MODELS.join(', ')}. Defaults to ${CLAUDE_AGENT_DEFAULT_MODEL}.`,
  ),
  effort: optionalInput(
    AgentCliEffortSchema,
    "Reasoning effort. Overrides the model's @effort suffix. Unsupported levels fall back to the nearest supported level.",
  ),
  session_id: optionalInput(
    Schema.NonEmptyString,
    'Continue an existing Claude Code session with a follow-up instruction, as its next turn. A session whose turn is still running refuses another until that turn is delivered.',
  ),
  fork_session: optionalInput(
    Schema.Boolean,
    'When true, branch from session_id into a new Claude session and leave the original session unchanged. Defaults to false.',
  ),
}).check(
  Schema.makeFilter((input) =>
    input.fork_session !== true || input.session_id != null
      ? undefined
      : { path: ['fork_session'], issue: 'fork_session requires session_id' },
  ),
);

type ClaudeAgentInput = typeof ClaudeAgentInputSchema.Type;

/** The two of the SDK's permission modes a launch runs under. */
type ClaudePermissionMode = Extract<PermissionMode, 'acceptEdits' | 'auto'>;

// ============================================================================
// Cards and usage
// ============================================================================

/**
 * The Claude counts in the one usage shape.
 * Claude reports the input the cache did not serve apart from its cache
 * reads and writes; the usage shape counts both inside the input, as every
 * other provider's usage does.
 */
function claudeUsageStats(
  uncachedInputTokens: number,
  outputTokens: number,
  cachedInputTokens: number,
  cacheWriteTokens: number,
  cost: number,
): TokenUsageStats {
  const inputTokens =
    uncachedInputTokens + cachedInputTokens + cacheWriteTokens;
  return {
    inputTokens,
    outputTokens,
    cost,
    ...cacheReadSplit(inputTokens, cachedInputTokens),
    ...(cacheWriteTokens > 0 && { cacheWriteTokens }),
  };
}

/** A Claude session's spend, in the SDK's per-model counts. */
const ClaudeSpendSchema = Schema.Struct({
  inputTokens: Schema.Finite,
  outputTokens: Schema.Finite,
  cacheReadInputTokens: Schema.Finite,
  cacheCreationInputTokens: Schema.Finite,
  costUSD: Schema.Finite,
});
type ClaudeSpend = typeof ClaudeSpendSchema.Type;
/** The counts that only grow while the session's total runs on: the
 *  token counts, not the estimated cost. */
const TOKEN_COUNTS = [
  'inputTokens',
  'outputTokens',
  'cacheReadInputTokens',
  'cacheCreationInputTokens',
] as const satisfies readonly (keyof ClaudeSpend)[];

/**
 * Each Claude session's spend as its last result in TeXRA reported it, by
 * session id. A resumed or forked session's results count on from the total
 * its transcript saved, so a turn's own spend is its result's less this.
 */
const CLAUDE_SESSION_SPEND: ValueFamily<ClaudeSpend> = Object.freeze({
  name: 'claude-code-session-spend',
  schema: ClaudeSpendSchema,
});

/**
 * The session's spend a result reports: the authoritative per-model totals,
 * main loop plus nested model calls, summed. Null when it reports nothing
 * spent: a crash or startup-failure result carries zeroed counts.
 */
export function claudeResultSpend(
  result: Pick<SDKResultMessage, 'modelUsage'>,
): ClaudeSpend | null {
  const models = Object.values(result.modelUsage);
  if (models.length === 0) return null;
  const sum = (count: keyof ClaudeSpend) =>
    Num.sumAll(models.map((model) => model[count]));
  const spend: ClaudeSpend = {
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    cacheReadInputTokens: sum('cacheReadInputTokens'),
    cacheCreationInputTokens: sum('cacheCreationInputTokens'),
    costUSD: sum('costUSD'),
  };
  return TOKEN_COUNTS.some((count) => spend[count] > 0) ? spend : null;
}

/**
 * A turn's usage: the session's spend after it less the spend before it.
 * A token count that went down means the total restarted where TeXRA did
 * not see it (a `/clear` outside TeXRA), and then the whole of `after` is
 * the turn's.
 */
export function claudeTurnUsage(
  after: ClaudeSpend,
  before: ClaudeSpend | undefined,
): TokenUsageStats {
  const restarted =
    before === undefined ||
    TOKEN_COUNTS.some((count) => after[count] < before[count]);
  const spent = (count: keyof ClaudeSpend) =>
    restarted ? after[count] : after[count] - before[count];
  return claudeUsageStats(
    spent('inputTokens'),
    spent('outputTokens'),
    spent('cacheReadInputTokens'),
    spent('cacheCreationInputTokens'),
    spent('costUSD'),
  );
}

/**
 * Build a tool-use log entry for a Claude `tool_use` content block.
 * Mirrors the rendering of Codex's command/file-change events while retaining
 * Claude's concrete built-in tool name. The entry stores the input only as
 * a record: every call, including a no-argument one, carries a JSON object
 * per the tool-use protocol, so a non-object input is the SDK breaking that
 * contract, which `violation` says for the caller to report rather than a
 * cast that silently misrepresents the value as a record.
 */
function buildClaudeToolUseLog(params: {
  toolName: string;
  input: unknown;
  status: ToolCallStatus;
}): { readonly log: ToolUseLog; readonly violation?: string } {
  const { toolName, input } = params;
  const log: ToolUseLog = {
    toolName: `claude:${toolName}`,
    summary: previewLabel(
      collapseWhitespace(describeToolInput(toolName, input)),
    ),
    input: Predicate.isObject(input) ? input : undefined,
    status: params.status,
  };
  return input === undefined || Predicate.isObject(input)
    ? { log }
    : {
        log,
        violation: `Claude tool "${toolName}" sent a non-object input (${typeof input}); expected a JSON object per the tool-use protocol.`,
      };
}

type ToolInput = { readonly [x: PropertyKey]: unknown };
type ToolSummary = (input: ToolInput, toolName: string) => string | undefined;

/** The input's string field `field` after `label` (the tool's name). */
const fieldSummary =
  (field: string, label?: string): ToolSummary =>
  (input, toolName) => {
    const value = input[field];
    return typeof value === 'string'
      ? `${label ?? toolName} ${value}`
      : undefined;
  };

/** A summary line for each supported built-in tool, undefined when its
 *  input lacks the field the line names. */
const TOOL_SUMMARIES = new Map<string, ToolSummary>([
  [
    'Bash',
    ({ command }) => (typeof command === 'string' ? command : undefined),
  ],
  ['Read', fieldSummary('file_path')],
  ['Edit', fieldSummary('file_path')],
  ['Write', fieldSummary('file_path')],
  ['NotebookEdit', fieldSummary('file_path')],
  ['Glob', fieldSummary('pattern')],
  ['Grep', fieldSummary('pattern')],
  ['WebFetch', fieldSummary('url')],
  ['WebSearch', fieldSummary('query')],
  ['Agent', fieldSummary('description')],
  ['TaskCreate', fieldSummary('subject', 'Create task:')],
  ['TaskGet', fieldSummary('taskId', 'Get task:')],
  ['TaskList', () => 'List tasks'],
  [
    'TaskUpdate',
    ({ subject, taskId, status }) => {
      const task = [subject, taskId].find(
        (value): value is string => typeof value === 'string',
      );
      if (!task) return undefined;
      return typeof status === 'string'
        ? `Update task: ${task} → ${status}`
        : `Update task: ${task}`;
    },
  ],
]);

/**
 * Produce a short summary line for the supported built-in tools. Falls back
 * to the tool name when the input shape isn't recognized.
 */
function describeToolInput(toolName: string, input: unknown): string {
  if (!Predicate.isObject(input)) return toolName;
  return TOOL_SUMMARIES.get(toolName)?.(input, toolName) ?? toolName;
}

// ============================================================================
// Streamed turn — drains the SDK's async generator into log entries and the
// turn its follow-up delivers.
// ============================================================================

/** The SDK's options for one turn, all but the abort controller the stream
 *  owns. */
type ClaudeTurnOptions = Omit<ClaudeAgentSdkOptions, 'abortController'>;

const runStreamedTurn = Effect.fn('runStreamedTurn')(function* (params: {
  prompt: string;
  logger: AgentTrace;
  options: ClaudeTurnOptions;
  /** Where each session's spend so far is kept. */
  values: CurrentValues;
}): Effect.fn.Return<AgentCliTurn, ToolError, Scope.Scope> {
  const { logger, prompt, options, values } = params;
  const turn = yield* AgentCliTurnRecord.make(logger, prompt);

  const query = yield* importClaudeAgentSdk().pipe(
    Effect.mapError(asToolError),
  );

  const backgroundTasks = new ClaudeBackgroundTaskTracker(logger);
  let spend: ClaudeSpend | null = null;
  /** The session's spend the turn's result counts on from. */
  let baseline: ClaudeSpend | undefined;
  let sessionId: string | undefined;
  /** Set when the provider reported the turn failed. */
  let failure: string | undefined;

  const onMessage = (raw: SDKMessage): void => {
    if ('session_id' in raw && raw.session_id) sessionId = raw.session_id;
    switch (raw.type) {
      case 'assistant':
        handleAssistantBlocks(raw.message.content, logger, turn);
        break;
      case 'user':
        if (Array.isArray(raw.message.content)) {
          handleToolResults(raw.message.content, turn);
        }
        break;
      case 'conversation_reset':
        // The session's total starts again from zero.
        baseline = undefined;
        break;
      case 'result':
        spend = claudeResultSpend(raw);
        if (raw.subtype === 'success') {
          if (typeof raw.result === 'string') turn.answer(raw.result);
        } else {
          failure =
            raw.errors?.join('\n') || raw.subtype || 'Claude Code error';
        }
        break;
      case 'system':
        switch (raw.subtype) {
          case 'init':
            logger.info(`Claude session ${raw.session_id} started`);
            // Claude Code starts a model or account without auto mode in
            // its default mode, which refuses edits and most commands.
            if (raw.permissionMode !== options.permissionMode)
              logger.warn(
                `Claude Code started in ${raw.permissionMode} mode, not ${options.permissionMode}: auto mode is unavailable for ${raw.model} or for this account, so edits and commands that need approval are refused. The default model, ${CLAUDE_AGENT_DEFAULT_MODEL}, has auto mode.`,
              );
            break;
          case 'background_tasks_changed':
            backgroundTasks.replace(raw.tasks);
            break;
        }
        break;
    }
  };
  // A resumed or forked session's spend so far, read before the CLI adds to it.
  baseline =
    options.resume === undefined
      ? undefined
      : yield* values
          .get(CLAUDE_SESSION_SPEND, options.resume)
          .pipe(Effect.mapError(asToolError));
  if (options.resume !== undefined && baseline === undefined)
    logger.warn(
      `TeXRA has no record of what Claude session ${options.resume} spent before, so this turn counts the session's whole total.`,
    );

  // Starting a query spawns the CLI; one that throws is a failed launch.
  const running = yield* Effect.try({
    try: () => query({ prompt, options }),
    catch: asToolError,
  });
  yield* Stream.fromAsyncIterable(running, asToolError).pipe(
    Stream.runForEach((raw) =>
      Effect.try({ try: () => onMessage(raw), catch: asToolError }),
    ),
    // Ending the stream's iteration does not stop the CLI: `close()` ends the
    // process, its pending requests and its in-process MCP servers. Only an
    // interrupted turn closes it; a finished one lets the CLI finish writing
    // its session.
    Effect.onInterrupt(() => Effect.sync(() => running.close())),
    Effect.ensuring(Effect.sync(() => backgroundTasks.finish())),
  );

  if (options.forkSession && (!sessionId || sessionId === options.resume)) {
    const forkFailure = 'Claude Code fork did not create a distinct session';
    failure = failure?.trim() ? `${failure}\n${forkFailure}` : forkFailure;
  }

  const usage = spend === null ? null : claudeTurnUsage(spend, baseline);
  if (spend !== null && sessionId !== undefined) {
    const key = sessionId;
    const total = spend;
    yield* values
      .modify(CLAUDE_SESSION_SPEND, [key], () =>
        Result.succeed([undefined, { [key]: total }] as const),
      )
      .pipe(
        Effect.catch((failed) =>
          Effect.sync(() =>
            logger.warn(
              `Could not record Claude session ${key}'s spend, so a later turn on it counts the session's whole total: ${failed.message}`,
            ),
          ),
        ),
      );
  }

  return turn.finish({
    usage,
    thread: sessionId,
    lines:
      usage !== null && usage.cost > 0
        ? [`<cost-usd>${usage.cost.toFixed(4)}</cost-usd>`]
        : undefined,
    failure,
  });
}, Effect.scoped);

function handleAssistantBlocks(
  blocks: SDKAssistantMessage['message']['content'],
  logger: AgentTrace,
  turn: AgentCliTurnRecord,
): void {
  for (const block of blocks) {
    switch (block.type) {
      case 'text':
        if (typeof block.text === 'string') turn.said(block.text);
        break;
      case 'thinking':
        if (typeof block.thinking === 'string') turn.thought(block.thinking);
        break;
      case 'tool_use': {
        if (typeof block.name !== 'string') break;
        if (typeof block.id !== 'string' || block.id.length === 0) break;
        const { log, violation } = buildClaudeToolUseLog({
          toolName: block.name,
          input: block.input,
          status: 'in_progress',
        });
        // The run's own trace: this runs inside the SDK stream's drain,
        // where no fiber is current.
        if (violation !== undefined) logger.warn(violation);
        turn.show(block.id, log);
        break;
      }
    }
  }
}

function handleToolResults(
  blocks: Exclude<SDKUserMessage['message']['content'], string>,
  turn: AgentCliTurnRecord,
): void {
  for (const block of blocks) {
    if (block.type !== 'tool_result') continue;
    const id = block.tool_use_id;
    if (typeof id !== 'string') continue;
    const log = turn.last(id);
    if (!log) continue;

    const isError = block.is_error === true;
    const update: Partial<ToolUseLog> = {
      ...(block.content !== undefined && { output: block.content }),
      ...(isError && {
        error: extractToolErrorMessage(block.content) ?? 'Tool error',
      }),
    };
    turn.show(id, {
      ...log,
      ...update,
      status: isError ? 'failed' : 'completed',
    });
  }
}

function extractToolErrorMessage(content: unknown): string | undefined {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    if (block != null && typeof block === 'object' && 'text' in block) {
      const { text } = block;
      if (typeof text === 'string') return text;
    }
  }
  return undefined;
}

// ============================================================================
// Tool
// ============================================================================

/** Prepare a launch: the model, the permission mode the run's approval
 *  policy grants, the environment and the binary, and the SDK options the
 *  turn runs with. */
const prepareLaunch = Effect.fn('claudeAgent.prepareLaunch')(function* (
  input: ClaudeAgentInput,
  { roots, cwd }: ToolEnv,
  autoApproved: boolean,
) {
  // File edits auto-accepted when a person approved the launch. When the
  // run's work is auto-approved, auto mode: its classifier runs what the
  // prompt asks for and refuses actions that go beyond it. No person
  // answers Claude Code's own prompts, so a call that would ask is refused.
  const permissionMode: ClaudePermissionMode = autoApproved
    ? 'auto'
    : 'acceptEdits';
  const claudeRun = yield* readClaudeCodeRun(input);
  const values = yield* GlobalValues;
  // Mirrors codex so subagents can see the project: a call from inside the
  // workspace runs in that directory with read access to the workspace root
  // for sibling files; an out-of-workspace cwd runs isolated. The SDK's
  // `Options` names these `cwd` / `additionalDirectories`, unlike codex.
  const { workingDirectory, additionalDirectories } =
    buildAgentWorkspaceOptions(roots.workspace, cwd);
  const pathToClaudeCodeExecutable = yield* findClaudeBinaryPath().pipe(
    Effect.mapError(
      (failure) =>
        new ToolError(
          `Could not locate the Claude Code binary: ${failure.message}`,
          { cause: failure },
        ),
    ),
  );
  // The env block reads the process environment, `Secrets` and the binary's
  // own word on its sign-in: no workspace.
  const env = yield* buildClaudeAgentEnv(pathToClaudeCodeExecutable).pipe(
    Effect.mapError(
      (failure) =>
        new ToolError(
          `Could not read the managed Anthropic API key: ${failure.message}`,
          { cause: failure },
        ),
    ),
  );
  const options: ClaudeTurnOptions = {
    model: claudeRun.model,
    permissionMode,
    env,
    systemPrompt: { type: 'preset', preset: 'claude_code' },
    settingSources: ['user', 'project', 'local'],
    ...(claudeRun.effort ? { effort: claudeRun.effort } : {}),
    ...(claudeRun.thinking ? { thinking: claudeRun.thinking } : {}),
    ...(workingDirectory ? { cwd: workingDirectory } : {}),
    ...(additionalDirectories?.length ? { additionalDirectories } : {}),
    ...(input.session_id ? { resume: input.session_id } : {}),
    ...(input.fork_session === true ? { forkSession: true } : {}),
    ...(pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable } : {}),
  };
  return {
    modelRef: claudeRun.ref,
    launchedLine: `Claude Code agent launched (model: ${claudeRun.ref}, effort: ${claudeRun.effort ?? 'none'}, permission: ${permissionMode}).${claudeRun.note ? ` ${claudeRun.note}` : ''}`,
    turn: (logger: AgentTrace) =>
      runStreamedTurn({ prompt: input.prompt, logger, options, values }),
  };
});

/** Claude Code as a tool and as a task's own agent. */
export const claudeCodeCli = agentCliTool({
  name: CLAUDE_AGENT_NAME,
  description:
    'Spin off a Claude Code agent (via @anthropic-ai/claude-agent-sdk) to perform code analysis, generation, or research. ' +
    "The agent runs the native `claude` binary locally and can read files, run commands, and make edits within the permissions this run's approval policy grants: file edits auto-accepted when the launch was approved, and Claude Code's auto mode under Auto-approve or an all-agent-work grant, which runs what the prompt asks for and refuses actions beyond it. " +
    'Auth: ANTHROPIC_API_KEY (the Anthropic key TeXRA stores, or the env var), CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`), or `claude login` OAuth session. ' +
    'Requires follow-up support. The launch returns a run ID. The follow-up includes the result and session_id. ' +
    'Pass session_id on a later call to continue that session with a follow-up, one turn per call. ' +
    'Set fork_session with session_id to branch from that session while leaving the original unchanged. It runs in the working directory of the calling agent and takes no directory argument, so parallel claude_code agents share that directory.',
  schema: ClaudeAgentInputSchema,
  label: 'Claude Code CLI',
  threadLabel: 'Claude Code session',
  idField: 'session_id',
  store: ClaudeAgentSessions,
  // A fork only reads its source session: it claims nothing.
  resumeId: (input: ClaudeAgentInput) =>
    input.fork_session === true ? undefined : (input.session_id ?? undefined),
  input: ({ prompt, model, thread }) => ({ prompt, model, session_id: thread }),
  prepare: prepareLaunch,
});
