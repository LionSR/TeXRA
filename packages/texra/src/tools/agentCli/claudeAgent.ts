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

// Node imports
import { createHash } from 'node:crypto';

// Third-party imports
import {
  Clock,
  Context,
  Effect,
  Exit,
  Layer,
  Number as Num,
  Predicate,
  Result,
  Schema,
  type Scope,
  Stream,
} from 'effect';

// Local imports
import type { PlanUsageWindow } from '@texra-ai/llm/node';
import {
  isClaudeCodeModel,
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
  NonNegativeIntSchema,
  previewLabel,
  type TokenUsageStats,
  type ToolCallStatus,
  type ToolUseLog,
  type UsageRoute,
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
  type AgentCliAccess,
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
  AccountInfo,
  ApiKeySource,
  EffortLevel,
  Options as ClaudeAgentSdkOptions,
  PermissionMode,
  Query,
  SDKAssistantMessage,
  SDKMessage,
  SDKRateLimitInfo,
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
  requirement: 'an Anthropic model',
};

/** The current models the `claude_code` tool's `model` input lists. */
const CLAUDE_AGENT_MODELS = listedAgentCliModels(CLAUDE_CODE_MODEL_RULE);

/** The models a person picks from for a Claude Code launch. The CLI also
 *  takes "no thinking", which is not an effort level it is sent. */
export const claudeAgentModelOptions = Effect.sync(() =>
  agentCliModelOptions(
    CLAUDE_AGENT_MODELS,
    (level) =>
      Schema.is(AgentCliEffortSchema)(level) || level === ReasoningEffort.NONE,
  ),
);

/** The model a Claude Code call runs when it names none. */
export const CLAUDE_AGENT_DEFAULT_MODEL: ModelRef =
  'anthropic/claude-sonnet-5-6';

/** What one Claude Code session runs: the SDK's model, effort and thinking. */
interface ClaudeCodeRun {
  /** The model's llm-zoo reference, the run's model label. */
  readonly ref: string;
  /** The API model ID the SDK takes. */
  readonly model: string;
  readonly effort: EffortLevel | undefined;
  readonly thinking: ThinkingConfig;
  /** Why the effort differs from the one asked for, for the run's log. */
  readonly note: string | undefined;
}

/**
 * The run a Claude Code call asks for: its model string
 * (`anthropic/<id>[@effort]`, else the default) and its own effort, through
 * the reasoning policy; a snapped effort's note goes to the log. Adaptive
 * thinking is sent when the model thinks on this request, and a request with
 * thinking off (`@none`) says so. Fails with a `ToolError` for a model Claude
 * Code cannot run.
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
      thinking: resolved.choice.thinking
        ? { type: 'adaptive' }
        : { type: 'disabled' },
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
    `Claude model reference, optionally with an effort suffix (e.g. 'anthropic/claude-opus-5-6' or 'anthropic/claude-opus-5-6@high'). Accepts these Anthropic models: ${CLAUDE_AGENT_MODELS.join(', ')}. Defaults to ${CLAUDE_AGENT_DEFAULT_MODEL}.`,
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
  inputTokens: NonNegativeIntSchema,
  outputTokens: NonNegativeIntSchema,
  cacheReadInputTokens: NonNegativeIntSchema,
  cacheCreationInputTokens: NonNegativeIntSchema,
  costUSD: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
}).check(
  Schema.makeFilter(
    ({ inputTokens, cacheReadInputTokens, cacheCreationInputTokens }) =>
      Number.isSafeInteger(
        inputTokens + cacheReadInputTokens + cacheCreationInputTokens,
      ),
    { message: 'Claude Code reported too many input tokens.' },
  ),
);
type ClaudeSpend = typeof ClaudeSpendSchema.Type;
const decodeModelUsage = Schema.decodeUnknownEffect(
  Schema.Record(Schema.String, ClaudeSpendSchema),
);
// The SDK reads these fields from the installed CLI. An invalid answer
// must fail the turn without discarding independently reported usage.
const isClaudeAnswer = Schema.is(
  Schema.Struct({
    result: Schema.String,
    is_error: Schema.Boolean,
    permission_denials: Schema.Array(
      Schema.Struct({
        tool_name: Schema.NonEmptyString,
        auto_mode_unchecked: Schema.optional(Schema.String),
      }),
    ),
  }),
);
const isClaudeErrors = Schema.is(Schema.Array(Schema.String));
/** The counts that only grow while the session's total runs on: the
 *  token counts, not the estimated cost. */
const TOKEN_COUNTS = [
  'inputTokens',
  'outputTokens',
  'cacheReadInputTokens',
  'cacheCreationInputTokens',
] as const satisfies readonly (keyof ClaudeSpend)[];

/**
 * The spend TeXRA has counted for each Claude session. A resumed or forked
 * session counts on from the total its transcript saved. If the estimated
 * cost falls, keep the amount already counted until the total starts over
 * or rises past it, so a correction cannot charge the same amount twice.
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
  modelUsage: Readonly<Record<string, ClaudeSpend>>,
): ClaudeSpend | null {
  const models = Object.values(modelUsage);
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

/** A guess longer than this is not a message a person would send as it
 *  stands, and would not fit the field that offers it. */
const SUGGESTION_MAX = 200;

/** The CLI's guess at the person's next message as one line, or undefined
 *  when it is empty or too long to offer. */
const readSuggestion = (text: string): string | undefined => {
  const line = text.trim().replaceAll(/\s+/g, ' ');
  return line === '' || line.length > SUGGESTION_MAX ? undefined : line;
};

/** The plan windows Claude Code has named for one account, by window name,
 *  each with when it was named. */
type AccountWindows = Map<
  string,
  { readonly at: number; readonly window: PlanUsageWindow }
>;

/**
 * What Claude Code has said in this process of the plan windows of the
 * account its latest turn was signed in to. A turn billed to a claude.ai
 * plan names one window whenever that window's standing changes
 * (`rate_limit_event`); a turn billed to an API key names none. An event
 * does not say whose window it is, so a turn says who it is signed in as
 * when it starts, and its windows are kept with that account's alone. Kept
 * while the plugin's process layer is up.
 */
export class ClaudeAccountLimits extends Context.Service<
  ClaudeAccountLimits,
  {
    /** Where a turn that starts signed in as `account` keeps the windows it
     *  is told: the latest turn's set when that turn was signed in to the
     *  same account, and otherwise a new empty one, which becomes the
     *  latest. A turn that cannot say who it is (`undefined`) always starts
     *  a new one: nothing says an earlier turn's windows are its account's.
     *  A turn still running on the account before keeps its own set. */
    readonly startTurn: (account: string | undefined) => AccountWindows;
    /** The windows of the account the latest turn was signed in to. */
    readonly latest: () => AccountWindows | undefined;
  }
>()('@texra-ai/texra/tools/agentCli/ClaudeAccountLimits') {
  static readonly layer = Layer.sync(ClaudeAccountLimits, () => {
    let latest:
      | {
          readonly account: string | undefined;
          readonly windows: AccountWindows;
        }
      | undefined;
    return {
      startTurn: (account) => {
        if (account === undefined || latest?.account !== account)
          latest = { account, windows: new Map() };
        return latest.windows;
      },
      latest: () => latest?.windows,
    };
  });
}

/** Who a turn's CLI is signed in as, from its answer at startup. Undefined
 *  when it does not answer: the stream then fails with the cause. */
const signedInAccount = (running: Query) =>
  Effect.tryPromise({
    try: () => running.initializationResult(),
    catch: asToolError,
  }).pipe(
    Effect.map((started): AccountInfo | undefined => started.account),
    Effect.catch(() => Effect.undefined),
  );

/** A digest of the address and organization `account` names, so it can be
 *  told from another without being kept or shown. Undefined when it names
 *  neither, as a CLI signed in with an API key does. */
const accountDigest = (account: AccountInfo | undefined) =>
  account?.email === undefined && account?.organization === undefined
    ? undefined
    : createHash('sha256')
        .update(JSON.stringify([account.email, account.organization]))
        .digest('hex');

/**
 * What pays for a turn, on the CLI's word: an API key when it names one, a
 * Claude subscription when it uses no key and its account has one. Undefined
 * when it says neither (a cloud provider, a bearer token).
 */
const turnRoute = (
  account: AccountInfo | undefined,
  apiKeySource: ApiKeySource,
): UsageRoute | undefined => {
  if (apiKeySource !== 'none') return 'api-key';
  return account?.subscriptionType === undefined
    ? undefined
    : 'claude-subscription';
};

/** The window a `rate_limit_event` names. The stream states the share used
 *  as a fraction and the reset in epoch seconds; a refused request has used
 *  its window up. Undefined when the event names no window or no share. */
const limitWindow = ({
  rateLimitType,
  status,
  utilization,
  resetsAt,
}: SDKRateLimitInfo): PlanUsageWindow | undefined => {
  const used = status === 'rejected' ? 1 : utilization;
  if (rateLimitType === undefined || used === undefined) return undefined;
  return {
    name: rateLimitType,
    percentUsed: Math.min(100, Math.round(used * 1000) / 10),
    ...(resetsAt !== undefined && { resetAt: resetsAt * 1000 }),
  };
};

/** The windows Claude Code has named for the account its latest turn was
 *  signed in to that have not reset since, as of the least recent of
 *  them. The CLI is not asked: an account it was switched to since that
 *  turn shows at its next one. */
const accountQuota = Effect.gen(function* () {
  const windows = (yield* ClaudeAccountLimits).latest();
  const now = yield* Clock.currentTimeMillis;
  const current = [...(windows?.values() ?? [])].filter(
    ({ window }) => window.resetAt === undefined || window.resetAt > now,
  );
  return current.length === 0
    ? {
        unknown:
          windows === undefined
            ? 'Claude Code names a plan window during a turn billed to a claude.ai plan, and no turn has run since TeXRA started.'
            : 'Claude Code names a plan window during a turn billed to a claude.ai plan, and has named none that still holds for the account its latest turn was signed in to.',
      }
    : {
        at: Math.min(...current.map(({ at }) => at)),
        windows: current.map(({ window }) => window),
      };
});

const runStreamedTurn = Effect.fn('runStreamedTurn')(function* (params: {
  prompt: string;
  logger: AgentTrace;
  options: ClaudeTurnOptions;
  /** Where each session's spend so far is kept. */
  values: CurrentValues;
  limits: ClaudeAccountLimits['Service'];
}): Effect.fn.Return<AgentCliTurn, ToolError, Scope.Scope> {
  const { logger, prompt, options, values, limits } = params;
  const clock = yield* Clock.Clock;
  const turn = yield* AgentCliTurnRecord.make(logger);

  const query = yield* importClaudeAgentSdk().pipe(
    Effect.mapError(asToolError),
  );

  const backgroundTasks = new ClaudeBackgroundTaskTracker(logger);
  // A resumed or forked session's spend before the CLI adds to it.
  let baseline =
    options.resume === undefined
      ? undefined
      : yield* values
          .get(CLAUDE_SESSION_SPEND, options.resume)
          .pipe(Effect.mapError(asToolError));
  if (options.resume !== undefined && baseline === undefined)
    logger.warn(
      `TeXRA has no record of what Claude session ${options.resume} spent before, so this turn counts the session's whole total.`,
    );

  // A single prompt has one result. The SDK can still yield notifications
  // or throw on process exit after reporting the session and its charges.
  let result: AgentCliTurn | undefined;
  let account: AccountInfo | undefined;
  let route: UsageRoute | undefined;

  const progress = (
    raw: Exclude<SDKMessage, SDKResultMessage>,
    windows: AccountWindows,
  ): void => {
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
      case 'rate_limit_event': {
        const window = limitWindow(raw.rate_limit_info);
        if (window !== undefined)
          windows.set(window.name, {
            at: clock.currentTimeMillisUnsafe(),
            window,
          });
        break;
      }
      case 'prompt_suggestion':
        // It follows the result it guesses from; a failed turn offers none.
        if (result !== undefined && result.failure === undefined)
          result = {
            ...result,
            suggestedFollowUp: readSuggestion(raw.suggestion),
          };
        break;
      case 'system':
        switch (raw.subtype) {
          case 'init':
            logger.info(`Claude session ${raw.session_id} started`);
            route = turnRoute(account, raw.apiKeySource);
            if (route === undefined)
              logger.info(
                'Claude Code did not say what pays for this turn, so its own cost estimate is recorded.',
              );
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

  const record = Effect.fnUntraced(function* (raw: SDKResultMessage) {
    if (result !== undefined)
      return yield* new ToolError(
        'Claude Code returned more than one result for a single prompt.',
      );
    const models = yield* decodeModelUsage(raw.modelUsage).pipe(
      Effect.mapError(
        (cause) =>
          new ToolError(`Invalid Claude Code usage. ${cause.message}`, {
            cause,
          }),
      ),
    );
    const spend = claudeResultSpend(models);
    if (spend !== null && !Schema.is(ClaudeSpendSchema)(spend))
      return yield* new ToolError(
        'Claude Code reported usage beyond the supported range.',
      );
    const estimate = spend === null ? null : claudeTurnUsage(spend, baseline);
    const lowerEstimate = estimate !== null && estimate.cost < 0;
    if (lowerEstimate)
      logger.warn(
        'Claude Code lowered its estimated session cost. This turn records its tokens with zero additional cost.',
      );
    // A subscription paid for the turn, so its estimate is not a cost.
    const usage = estimate && {
      ...estimate,
      ...((lowerEstimate || route === 'claude-subscription') && { cost: 0 }),
      ...(route !== undefined && { usageRoute: route }),
    };

    const errors: string[] = [];
    if (raw.subtype !== 'success') {
      errors.push(
        isClaudeErrors(raw.errors)
          ? raw.errors.join('\n') || raw.subtype
          : 'Claude Code returned an invalid error result.',
      );
    } else if (!isClaudeAnswer(raw)) {
      errors.push('Claude Code returned an invalid answer.');
    } else if (raw.is_error) {
      // An unchecked denial leaves the assistant's final text in result.
      const denied = raw.permission_denials.find(
        (d) => d.auto_mode_unchecked !== undefined,
      );
      errors.push(
        denied && raw.api_error_status == null
          ? `Claude Code could not get approval for ${denied.tool_name}.`
          : raw.result.trim() || 'Claude Code returned an error.',
      );
    } else {
      turn.answer(raw.result);
    }

    // On startup failure the CLI can emit a provisional ID before it
    // opens a transcript. Only the original request knows what to retry.
    const startupFailed =
      raw.subtype === 'error_during_execution' &&
      raw.startup_failure_reason !== undefined;
    let thread: string | undefined;
    if (!startupFailed) {
      if (
        Schema.is(Schema.NonEmptyString)(raw.session_id) &&
        !(options.forkSession && raw.session_id === options.resume)
      ) {
        thread = raw.session_id;
      } else {
        errors.push(
          options.forkSession
            ? 'Claude Code fork did not create a distinct session.'
            : 'Claude Code returned no session ID.',
        );
        // A billed turn without an ID can still update the session it
        // resumed. A fork must never write the source session's baseline.
        if (!options.forkSession) thread = options.resume;
      }
    }
    result = turn.finish({
      usage,
      thread,
      lines:
        usage !== null && usage.cost > 0
          ? [`<cost-usd>${usage.cost.toFixed(4)}</cost-usd>`]
          : undefined,
      failure: errors.length ? errors.join('\n') : undefined,
    });
    if (spend !== null && thread !== undefined) {
      const total =
        lowerEstimate && baseline
          ? { ...spend, costUSD: baseline.costUSD }
          : spend;
      yield* values
        .modify(CLAUDE_SESSION_SPEND, [thread], () =>
          Result.succeed([undefined, { [thread]: total }] as const),
        )
        .pipe(
          Effect.catch((failed) =>
            Effect.sync(() =>
              logger.warn(
                `Could not record Claude session ${thread}'s spend. A later turn may count it again: ${failed.message}`,
              ),
            ),
          ),
        );
    }
  }, Effect.uninterruptible);

  const stream = yield* Effect.acquireUseRelease(
    Effect.try({ try: () => query({ prompt, options }), catch: asToolError }),
    (running) =>
      Effect.gen(function* () {
        account = yield* signedInAccount(running);
        // Before the first message, so a window is never kept for an
        // account other than the one the turn runs on.
        const windows = limits.startTurn(accountDigest(account));
        yield* Stream.runForEach(
          Stream.fromAsyncIterable(running, asToolError),
          (raw) =>
            raw.type === 'result'
              ? record(raw)
              : Effect.try({
                  try: () => progress(raw, windows),
                  catch: asToolError,
                }),
        );
      }),
    // Ending iteration alone does not stop a running CLI and its MCP
    // servers. On normal completion let it finish writing its session.
    (running, exit) =>
      Exit.isFailure(exit) ? Effect.sync(() => running.close()) : Effect.void,
  ).pipe(
    Effect.ensuring(Effect.sync(() => backgroundTasks.finish())),
    Effect.result,
  );
  if (Result.isFailure(stream)) {
    if (result === undefined) return yield* stream.failure;
    // The SDK also throws for an error result. Report that error once.
    const { message } = stream.failure;
    if (result.failure === undefined) return { ...result, failure: message };
    if (!message.includes(result.failure))
      logger.warn(
        `Claude Code also failed while closing the stream: ${message}`,
      );
  }
  if (result === undefined)
    return yield* new ToolError('Claude Code ended before reporting a result.');
  return result;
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
  { autoApproved, answersPerson, mcp }: AgentCliAccess,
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
  const limits = yield* ClaudeAccountLimits;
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
    ...(mcp && {
      mcpServersDelivery: 'initialize',
      mcpServers: {
        [mcp.name]: {
          type: 'http',
          url: mcp.url,
          headers: { Authorization: `Bearer ${mcp.token}` },
        },
      },
      allowedTools: mcp.tools.map((tool) => `mcp__${mcp.name}__${tool}`),
    }),
    ...(claudeRun.effort ? { effort: claudeRun.effort } : {}),
    thinking: claudeRun.thinking,
    ...(workingDirectory ? { cwd: workingDirectory } : {}),
    ...(additionalDirectories?.length ? { additionalDirectories } : {}),
    ...(input.session_id ? { resume: input.session_id } : {}),
    ...(input.fork_session === true ? { forkSession: true } : {}),
    ...(pathToClaudeCodeExecutable ? { pathToClaudeCodeExecutable } : {}),
    // The CLI guesses the next message after its result, from the turn's
    // own prompt cache. It makes none on a session's first turn, or when the
    // person turned suggestions off in their Claude Code settings.
    ...(answersPerson ? { promptSuggestions: true } : {}),
  };
  return {
    modelRef: claudeRun.ref,
    launchedLine: `Claude Code agent launched (model: ${claudeRun.ref}, effort: ${claudeRun.effort ?? 'none'}, permission: ${permissionMode}).${claudeRun.note ? ` ${claudeRun.note}` : ''}`,
    turn: (logger: AgentTrace) =>
      runStreamedTurn({
        prompt: input.prompt,
        logger,
        options,
        values,
        limits,
      }),
  };
});

/** Claude Code as a tool and as a task's own agent. */
export const claudeCodeCli = agentCliTool(
  {
    name: CLAUDE_AGENT_NAME,
    description:
      'Spin off a Claude Code agent (via @anthropic-ai/claude-agent-sdk) to perform code analysis, generation, or research. ' +
      "The agent runs the native `claude` binary locally and can read files, run commands, and make edits within the permissions this run's approval policy grants: file edits auto-accepted when the launch was approved, and Claude Code's auto mode under Auto-approve or an all-agent-work grant, which runs what the prompt asks for and refuses actions beyond it. " +
      'Auth: ANTHROPIC_API_KEY (the Anthropic key TeXRA stores, or the env var), CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`), or `claude login` OAuth session. ' +
      'Each call runs one turn. ' +
      'Set fork_session with session_id to branch from that session while leaving the original unchanged. It runs in the working directory of the calling agent and takes no directory argument, so parallel claude_code agents share that directory.',
    schema: ClaudeAgentInputSchema,
    label: 'Claude Code',
    threadLabel: 'Claude Code session',
    idField: 'session_id',
    store: ClaudeAgentSessions,
    // A fork only reads its source session: it claims nothing.
    resumeId: (input: ClaudeAgentInput) =>
      input.fork_session === true ? undefined : (input.session_id ?? undefined),
    input: ({ prompt, model, thread }) => ({
      prompt,
      model,
      session_id: thread,
    }),
    prepare: prepareLaunch,
  },
  accountQuota,
);
