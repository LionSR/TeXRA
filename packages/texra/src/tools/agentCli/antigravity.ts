/**
 * Antigravity tool — spin off a Google Antigravity agent through the
 * Antigravity CLI's Agent Client Protocol server (`agy acp`).
 *
 * Each call runs one Antigravity turn in a child run and delivers its
 * result as a follow-up to the parent.
 * Without a session_id a new Antigravity session starts; with one, the
 * prompt continues that session.
 *
 * The protocol is ACP version 1: JSON-RPC 2.0, one message a line, over the
 * CLI's stdin and stdout. Two things here are the CLI's own and not the
 * stable protocol's: `session/set_model` with the model list a session
 * reports, and the mode id `accept-edits`, which is set only when the
 * session lists it. Each turn starts its own `agy acp` process and ends it;
 * the session lives in the CLI's own store, so a later process resumes it.
 * The CLI handles its own sign-in.
 */

// Third-party imports
import {
  Cache,
  Clock,
  Context,
  Duration,
  Effect,
  Layer,
  Option,
  Result,
  Schema,
  SemVer,
  Struct,
} from 'effect';
import {
  EFFORT_SCALE,
  namedWindowSpan,
  percentUsedFromFraction,
  type PlanUsageWindow,
  type ReasoningEffort,
} from '@texra-ai/llm';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import { inheritedProjectEnv } from '@texra-ai/worldline/node';
import {
  asToolError,
  connectJsonRpcProcess,
  optionalInput,
  ToolError,
  type AgentQuota,
  type ToolEnv,
} from '@texra-ai/worldline/plugins';
import {
  collapseWhitespace,
  previewLabel,
  type ToolCallStatus,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';
import { buildMcpToolName } from '@texra-ai/worldline/transcript';

// Local file imports
import type { AgentModelOption } from '@texra/shared/pickerOptions';
import { AntigravitySessions } from './agentCliSessionStores';
import {
  agentCliTool,
  type AgentCliTurnRecord,
  agentPromptField,
  buildAgentWorkspaceOptions,
  editedFile,
  threadIdInput,
  type AgentCliAccess,
} from './agentCliShared';
import { runAgy } from './cliAccounts';
import { executableOnPath } from './vendorPackages';
import type { AgentMcp } from './agentMcp';

// ============================================================================
// Schema
// ============================================================================

const AntigravityInputSchema = Schema.Struct({
  prompt: agentPromptField('Antigravity', 'session_id'),
  model: optionalInput(
    Schema.String,
    "One of the Antigravity CLI's own model ids, which carry the thinking level (e.g. 'gemini-4-neon-high'). An id the signed-in plan does not serve is refused with the ids it does. Defaults to the model the CLI is set to.",
  ),
  session_id: threadIdInput(
    'Continue an existing Antigravity session with a follow-up instruction, as its next turn. A session whose turn is still running refuses another until that turn is delivered.',
  ),
});

type AntigravityInput = typeof AntigravityInputSchema.Type;

/** The tool's name, and the agent and driving tool its runs carry. */
const ANTIGRAVITY_AGENT_NAME = 'antigravity';

/** The reference a launch names one of the CLI's models by. The CLI serves
 *  other makers' models too; the reference names the CLI's own id under
 *  Google, whose plan pays for the turn. */
const MODEL_REF_PREFIX = 'google/';
const antigravityModelRef = (id: string) => `${MODEL_REF_PREFIX}${id}`;

/** The model the CLI is set to: what a launch that names none runs. */
export const ANTIGRAVITY_DEFAULT_MODEL = antigravityModelRef(
  ANTIGRAVITY_AGENT_NAME,
);

/** The card name of an Antigravity tool call that is not a command. */
const ANTIGRAVITY_STEP_TOOL = 'antigravity_step';

/** The CLI's mode that edits files in the workspace without asking. */
const EDITS_MODE = 'accept-edits';

/** The ACP version this tool speaks. */
const ACP_VERSION = 1;

// ============================================================================
// Protocol
// ============================================================================

const InitializedSchema = Schema.Struct({
  protocolVersion: Schema.Finite,
  agentCapabilities: Schema.optional(
    Schema.Struct({
      mcpCapabilities: Schema.optional(
        Schema.Struct({
          http: Schema.optional(Schema.Boolean),
        }),
      ),
    }),
  ),
});

/** What `session/new` and `session/resume` answer. The protocol's resume
 *  answer names no session: the caller sent its id. */
const SessionSchema = Schema.Struct({
  sessionId: Schema.optional(Schema.String),
  modes: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        availableModes: Schema.Array(Schema.Struct({ id: Schema.String })),
      }),
    ),
  ),
  models: Schema.optional(
    Schema.Struct({
      availableModels: Schema.optional(
        Schema.Array(Schema.Struct({ modelId: Schema.String })),
      ),
    }),
  ),
});

const PromptResultSchema = Schema.Struct({
  stopReason: Schema.String,
  usage: Schema.optional(
    Schema.Struct({
      inputTokens: Schema.Finite,
      outputTokens: Schema.Finite,
      cachedReadTokens: Schema.optional(Schema.Finite),
    }),
  ),
});

const ToolCallUpdateSchema = Schema.Struct({
  sessionUpdate: Schema.Literals(['tool_call', 'tool_call_update']),
  toolCallId: Schema.String,
  name: Schema.optional(Schema.NullOr(Schema.String)),
  title: Schema.optional(Schema.NullOr(Schema.String)),
  kind: Schema.optional(Schema.NullOr(Schema.String)),
  status: Schema.optional(Schema.NullOr(Schema.String)),
  rawInput: Schema.optional(Schema.Unknown),
  content: Schema.optional(
    Schema.NullOr(
      Schema.Array(
        Schema.Struct({
          content: Schema.optional(
            Schema.Struct({ text: Schema.optional(Schema.String) }),
          ),
          /** The file a `diff` shows the change of. */
          path: Schema.optional(Schema.String),
        }),
      ),
    ),
  ),
  /** The files the call works on. */
  locations: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ path: Schema.String }))),
  ),
});
type ToolCallUpdate = typeof ToolCallUpdateSchema.Type;

/** What a session reports while a turn runs. Only text and tool calls are
 *  shown; every other update (usage, title, commands, modes) is the CLI's
 *  own bookkeeping. */
const SessionUpdateSchema = Schema.Struct({
  update: Schema.Union([
    Schema.Struct({
      sessionUpdate: Schema.Literals([
        'agent_message_chunk',
        'agent_thought_chunk',
      ]),
      content: Schema.Struct({ text: Schema.optional(Schema.String) }),
      messageId: Schema.optional(Schema.NullOr(Schema.String)),
    }),
    ToolCallUpdateSchema,
    Schema.Struct({ sessionUpdate: Schema.String }),
  ]),
});
const decodeSessionUpdate = Schema.decodeUnknownOption(SessionUpdateSchema);

// ACP labels both shell commands and MCP calls as "execute". Only the
// structured call identifies a server and tool. A title conveys no grant.
const McpCallSchema = Schema.Struct({
  name: Schema.Literal('call_mcp_tool'),
  rawInput: Schema.Struct({
    ServerName: Schema.String,
    ToolName: Schema.String,
    Arguments: Schema.Unknown,
  }),
});
const isMcpCall = Schema.is(McpCallSchema);

const PermissionRequestSchema = Schema.Struct({
  toolCall: ToolCallUpdateSchema.mapFields(
    Struct.pick(['title', 'name', 'rawInput']),
  ),
  options: Schema.Array(
    Schema.Struct({ optionId: Schema.String, kind: Schema.String }),
  ),
});
const decodePermissionRequest = Schema.decodeUnknownResult(
  PermissionRequestSchema,
);

// ============================================================================
// Streamed turn
// ============================================================================

/** A tool call as its card: a command as the native bash card, anything
 *  else by its title. */
function antigravityToolLog(call: ToolCallUpdate, env: ToolEnv): ToolUseLog {
  let status: ToolCallStatus = 'in_progress';
  if (call.status === 'completed') status = 'completed';
  if (call.status === 'failed') status = 'failed';
  const output = (call.content ?? [])
    .flatMap((part) => part.content?.text ?? [])
    .join('\n')
    .trimEnd();
  const title = call.title ?? call.kind ?? 'tool';
  // ACP names the files of an edit by the diffs it shows and the locations
  // it works on, and those of a deletion by its locations alone.
  const deleted = call.kind === 'delete';
  const changed = new Set([
    ...(call.content ?? []).flatMap((part) => part.path ?? []),
    ...(deleted || call.kind === 'edit'
      ? (call.locations ?? []).map(({ path }) => path)
      : []),
  ]);
  const shared = {
    ...(changed.size > 0 && {
      edits: [...changed].map((file) => editedFile(env, file, deleted)),
    }),
    summary: previewLabel(collapseWhitespace(title)),
    ...(output && { output }),
    status,
  };
  if (isMcpCall(call)) {
    const { ServerName, ToolName, Arguments } = call.rawInput;
    return {
      toolName: buildMcpToolName(ServerName, ToolName),
      input: Arguments,
      ...shared,
    };
  }
  return call.kind === 'execute'
    ? {
        toolName: 'bash',
        input: { command: title },
        ...shared,
        ...(status === 'failed' && { error: 'Command failed' }),
      }
    : { toolName: ANTIGRAVITY_STEP_TOOL, input: call.rawInput, ...shared };
}

interface AntigravityLaunch {
  /** Where the agent works. */
  readonly env: ToolEnv;
  readonly mcp?: AgentMcp;
  readonly binary: string;
  readonly cwd: string;
  readonly additionalDirectories: readonly string[];
  readonly sessionId: string | undefined;
  readonly model: string | undefined;
  readonly prompt: string;
  /** Whether the run's work is auto-approved: the agent's requests are then
   *  granted, and otherwise it edits files and is refused anything it asks
   *  about. */
  readonly autoApproved: boolean;
}

/** Run one turn on an `agy acp` process, showing its text and tool calls on
 *  the child's trace. */
function runTurn(
  launch: AntigravityLaunch,
  turn: AgentCliTurnRecord,
): Effect.Effect<void, ToolError, ChildProcessSpawner> {
  const { logger } = turn;
  return Effect.gen(function* () {
    // Text arrives in chunks under a message id; a message is logged whole
    // when the next one, a tool call or the turn's end follows it.
    let open:
      | {
          readonly thought: boolean;
          readonly id: string | null | undefined;
          text: string;
        }
      | undefined;
    const closeMessage = Effect.suspend(() => {
      if (open === undefined) return Effect.void;
      const { thought, text } = open;
      open = undefined;
      return thought ? turn.thought(text) : turn.said(text);
    });
    // An update names only the fields that changed, so each call's card is
    // built from everything said about it so far.
    const calls = new Map<string, ToolCallUpdate>();
    // What the agent asked to do and was not let: a line of the result each.
    const refused: string[] = [];

    // The agent's one request: may it run this tool call.
    const onRequest = Effect.fnUntraced(function* (
      method: string,
      params: unknown,
    ): Effect.fn.Return<Option.Option<unknown>> {
      if (method !== 'session/request_permission') return Option.none();
      const cancel = (reason: string) => {
        refused.push(reason);
        return Effect.as(
          logger.warn(reason),
          Option.some({ outcome: { outcome: 'cancelled' } }),
        );
      };
      const request = decodePermissionRequest(params);
      if (Result.isFailure(request))
        return yield* cancel(
          `Antigravity asked for permission in a form TeXRA cannot read, so the request was cancelled. ${request.failure.message}`,
        );
      const { toolCall: call, options } = request.success;
      const title = call.title ?? 'a tool';
      const delegated =
        launch.mcp &&
        isMcpCall(call) &&
        call.rawInput.ServerName === launch.mcp.name &&
        launch.mcp.tools.includes(call.rawInput.ToolName);
      const allowed = launch.autoApproved || delegated;
      const wanted = allowed ? 'allow_once' : 'reject_once';
      const option = options.find(({ kind }) => kind === wanted);
      if (allowed && !option)
        return yield* cancel(
          `Antigravity asked to run "${title}" but offered no way to allow it once, so the request was cancelled.`,
        );
      if (!allowed) {
        refused.push(`Refused, as this launch was not auto-approved: ${title}`);
        yield* logger.warn(
          `Antigravity asked to run "${title}" and was refused: this launch was not auto-approved.`,
        );
      }
      return Option.some({
        outcome: option
          ? { outcome: 'selected', optionId: option.optionId }
          : { outcome: 'cancelled' },
      });
    });
    const onNotification = Effect.fnUntraced(function* (
      method: string,
      params: unknown,
    ) {
      if (method !== 'session/update') return;
      const update = Option.getOrUndefined(decodeSessionUpdate(params))?.update;
      if (update === undefined) return;
      if ('toolCallId' in update) {
        yield* closeMessage;
        const call = { ...calls.get(update.toolCallId), ...update };
        const log = antigravityToolLog(call, launch.env);
        if (log.status === 'in_progress') calls.set(update.toolCallId, call);
        else calls.delete(update.toolCallId);
        yield* turn.show(update.toolCallId, log);
      } else if ('content' in update) {
        const thought = update.sessionUpdate === 'agent_thought_chunk';
        const id = update.messageId;
        if (open?.thought !== thought || open.id !== id) {
          yield* closeMessage;
          open = { thought, id, text: '' };
        }
        open.text += update.content.text ?? '';
      }
    });

    const handle = yield* (yield* ChildProcessSpawner)
      .spawn(
        ChildProcess.make(
          launch.binary,
          [
            'acp',
            ...launch.additionalDirectories.flatMap((dir) => [
              '--add-dir',
              dir,
            ]),
          ],
          {
            cwd: launch.cwd,
            stdin: 'pipe',
            stdout: 'pipe',
            stderr: 'pipe',
            // Other providers' keys never reach the CLI or what it prints.
            // An update mid-turn would replace the binary under the session.
            env: {
              ...(yield* inheritedProjectEnv('google')),
              AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
            },
            extendEnv: false,
          },
        ),
      )
      .pipe(Effect.mapError(asToolError));
    const { connection } = yield* connectJsonRpcProcess(handle, {
      framing: 'lines',
      onNotification,
      onRequest,
      stderrTailLimit: 2000,
      onStderr: () => Effect.void,
      drainTimeout: '2 seconds',
      end: (_exit, tail) =>
        Effect.succeed(
          `The Antigravity CLI exited before it answered.${tail ? `\n${tail}` : ''}`,
        ),
    });
    const ask = <S extends Schema.Top>(
      method: string,
      params: object,
      answer: S,
    ): Effect.Effect<S['Type'], ToolError, S['DecodingServices']> =>
      connection
        .request(method, params)
        .pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(answer)),
          Effect.mapError(asToolError),
        );

    const { protocolVersion, agentCapabilities } = yield* ask(
      'initialize',
      {
        protocolVersion: ACP_VERSION,
        clientCapabilities: {},
        clientInfo: { name: 'texra', title: 'TeXRA', version: '1' },
      },
      InitializedSchema,
    );
    if (protocolVersion !== ACP_VERSION) {
      return yield* new ToolError(
        `The Antigravity CLI speaks Agent Client Protocol version ${protocolVersion}; TeXRA speaks version ${ACP_VERSION}. Update TeXRA or the CLI.`,
      );
    }
    const http = agentCapabilities?.mcpCapabilities?.http === true;
    const mcp = http ? launch.mcp : undefined;
    if (launch.mcp && !mcp)
      yield* logger.warn(
        `This Antigravity CLI cannot connect to TeXRA over HTTP, so it works without these TeXRA tools: ${launch.mcp.tools.join(', ')}. Update agy to use them.`,
      );
    const session = yield* ask(
      launch.sessionId === undefined ? 'session/new' : 'session/resume',
      {
        ...(launch.sessionId !== undefined && { sessionId: launch.sessionId }),
        cwd: launch.cwd,
        mcpServers: mcp
          ? [
              {
                type: 'http',
                name: mcp.name,
                url: mcp.url,
                headers: [
                  { name: 'Authorization', value: `Bearer ${mcp.token}` },
                ],
              },
            ]
          : [],
      },
      SessionSchema,
    ).pipe(
      Effect.mapError((error) =>
        /authenticat/i.test(error.message)
          ? new ToolError(
              `${error.message}. Sign in to the Antigravity CLI by running \`agy\` in a terminal.`,
              { cause: error },
            )
          : error,
      ),
    );
    const sessionId = session.sessionId ?? launch.sessionId;
    if (sessionId === undefined) {
      return yield* new ToolError(
        'The Antigravity CLI started a session without naming it.',
      );
    }
    // Without the mode the session asks before an edit too, and is refused.
    if (
      !launch.autoApproved &&
      session.modes?.availableModes.some(({ id }) => id === EDITS_MODE)
    ) {
      yield* ask(
        'session/set_mode',
        { sessionId, modeId: EDITS_MODE },
        Schema.Unknown,
      );
    }
    if (launch.model !== undefined) {
      const served = (session.models?.availableModels ?? []).map(
        ({ modelId }) => modelId,
      );
      yield* ask(
        'session/set_model',
        { sessionId, modelId: launch.model },
        Schema.Unknown,
      ).pipe(
        Effect.mapError(
          (error) =>
            new ToolError(
              `Antigravity refused the model '${launch.model}' (${error.message}). It serves: ${served.join(', ')}.`,
              { cause: error },
            ),
        ),
      );
    }
    const { stopReason, usage } = yield* ask(
      'session/prompt',
      { sessionId, prompt: [{ type: 'text', text: launch.prompt }] },
      PromptResultSchema,
    );
    yield* closeMessage;

    yield* turn.named(sessionId);
    // The CLI counts cache reads beside the input; the usage record counts
    // them inside it.
    yield* turn.finish({
      usage: usage
        ? {
            inputTokens: usage.inputTokens + (usage.cachedReadTokens ?? 0),
            outputTokens: usage.outputTokens,
            cost: 0,
            cachedInputTokens: usage.cachedReadTokens,
          }
        : null,
      lines: [
        ...(stopReason === 'end_turn'
          ? []
          : [`The turn stopped early: ${stopReason}.`]),
        ...refused,
      ],
    });
  }).pipe(Effect.scoped);
}

// ============================================================================
// Tool
// ============================================================================

/** The `agy` binary on the search path, the CLI's own installer's folder
 *  included. */
export const findAntigravityBinary = executableOnPath('agy');

/** The models the installed CLI lists, read when a person picks this agent:
 *  its own setting first, then each model with the levels it names. */
export const antigravityModelOptions = Effect.fn('antigravityModelOptions')(
  function* () {
    const binary = yield* findAntigravityBinary;
    if (!binary)
      return yield* new ToolError(
        'Install the Antigravity CLI to list models.',
      );
    const result = yield* runAgy(binary, ['models'], 10_000);
    if (!result.success)
      return yield* new ToolError(
        `Could not list Antigravity models. ${result.stderr.trim() || result.end._tag}`,
      );
    // agy models emits tab-separated ids and names. Group only explicit
    // level suffixes, preserving the exact id the CLI accepts for each.
    const groups = new Map<
      string,
      {
        label: string;
        value: string;
        variants: { level: ReasoningEffort; value: string }[];
      }
    >();
    for (const line of result.stdout.split(/\r?\n/)) {
      const [id, name] = line.split('\t');
      if (!id || !name) continue;
      const level = EFFORT_SCALE.find(
        (level) =>
          id.endsWith(`-${level}`) && name.toLowerCase().endsWith(`(${level})`),
      );
      const key = level ? id.slice(0, -level.length - 1) : id;
      const value = antigravityModelRef(id);
      const group = groups.get(key) ?? {
        label: level ? name.slice(0, -level.length - 2).trimEnd() : name,
        value,
        variants: [],
      };
      if (level) group.variants.push({ level, value });
      groups.set(key, group);
    }
    if (!groups.size)
      return yield* new ToolError(
        'No models returned by agy models. Check your Antigravity sign-in.',
      );
    const options: AgentModelOption[] = [
      { value: ANTIGRAVITY_DEFAULT_MODEL, label: 'CLI default' },
    ];
    for (const { label, value, variants } of groups.values()) {
      const [first] = variants;
      const levels = EFFORT_SCALE.filter((level) =>
        variants.some((v) => v.level === level),
      );
      options.push({
        label,
        value,
        efforts: first && { levels, variants, sent: first.level },
      });
    }
    return options;
  },
);

const prepareLaunch = Effect.fn('antigravity.prepareLaunch')(function* (
  input: AntigravityInput,
  env: ToolEnv,
  { autoApproved, mcp }: AgentCliAccess,
) {
  const binary = yield* findAntigravityBinary;
  if (binary === undefined) {
    return yield* new ToolError(
      'The Antigravity CLI (`agy`) was not found. Install it from https://antigravity.google and sign in by running `agy` once.',
    );
  }
  const workspace = buildAgentWorkspaceOptions(env.roots.workspace, env.cwd);
  if (workspace.workingDirectory === undefined) {
    return yield* new ToolError(
      'antigravity needs a working directory, and this run has none.',
    );
  }
  const model = input.model ?? undefined;
  const launch: AntigravityLaunch = {
    env,
    mcp,
    binary,
    cwd: workspace.workingDirectory,
    additionalDirectories: workspace.additionalDirectories ?? [],
    sessionId: input.session_id,
    model,
    prompt: input.prompt,
    autoApproved,
  };
  const spawner = yield* ChildProcessSpawner;
  return {
    modelRef:
      model === undefined
        ? ANTIGRAVITY_DEFAULT_MODEL
        : antigravityModelRef(model),
    launchedLine: `Antigravity agent launched (model: ${model ?? "the CLI's current model"}, permission: ${autoApproved ? 'every request granted' : 'file edits only'}).`,
    turn: (record: AgentCliTurnRecord) =>
      runTurn(launch, record).pipe(
        Effect.provideService(ChildProcessSpawner, spawner),
      ),
  };
});

// ============================================================================
// Account quota
// ============================================================================

/** The first `agy` whose `usage` command reads the account's quota with the
 *  sign-in it already has and does nothing else. An earlier one has no such
 *  command, and may take the word for a prompt or open a browser to sign
 *  in, so it is never asked. */
const USAGE_MIN_VERSION = SemVer.parseUnsafe('1.5.22');

/** `agy usage --output-format json`: one line, each group a family of
 *  models and each bucket one of its windows. */
const UsageReplySchema = Schema.fromJsonString(
  Schema.Struct({
    status: Schema.Literal('SUCCESS'),
    command: Schema.Struct({
      name: Schema.Literal('usage'),
      data: Schema.Struct({
        groups: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            buckets: Schema.Array(
              Schema.Struct({
                /** `weekly`, `5h`. */
                window: Schema.String,
                remaining_fraction: Schema.Finite,
                reset_time: Schema.optional(Schema.NullOr(Schema.String)),
                /** A window the account is not metered by. */
                disabled: Schema.optional(Schema.NullOr(Schema.Boolean)),
              }),
            ),
          }),
        ),
      }),
    }),
  }),
);

/** The CLI's own word on a failed read. */
const UsageErrorSchema = Schema.fromJsonString(
  Schema.Struct({ status: Schema.Literal('ERROR'), error: Schema.String }),
);

/** What the CLI at `binary` says of its account's quota now. */
const readAccountQuota = Effect.fn('antigravity.readAccountQuota')(function* (
  binary: string,
): Effect.fn.Return<AgentQuota, never, ChildProcessSpawner> {
  const stated = yield* runAgy(binary, ['--version'], 5000);
  const version = SemVer.parse(/\d+\.\d+\.\d+/.exec(stated.stdout)?.[0] ?? '');
  if (!stated.success || Result.isFailure(version))
    return { unknown: 'The Antigravity CLI did not state its version.' };
  if (SemVer.isLessThan(version.success, USAGE_MIN_VERSION))
    return {
      unknown: `Antigravity CLI ${SemVer.format(version.success)} cannot report its quota; ${SemVer.format(USAGE_MIN_VERSION)} or later can.`,
    };
  const result = yield* runAgy(
    binary,
    ['usage', '--output-format', 'json'],
    30_000,
  );
  const at = yield* Clock.currentTimeMillis;
  // The CLI may print log lines around its answer.
  const lines = result.stdout.split(/\r?\n/).map((line) => line.trim());
  for (const line of lines) {
    const reply = Schema.decodeUnknownOption(UsageReplySchema)(line);
    if (Option.isNone(reply)) continue;
    const windows = reply.value.command.data.groups.flatMap((group) =>
      group.buckets.flatMap((bucket): PlanUsageWindow[] => {
        if (bucket.disabled === true) return [];
        const reset = Date.parse(bucket.reset_time ?? '');
        return [
          {
            name: bucket.window,
            model: group.name,
            percentUsed: percentUsedFromFraction(1 - bucket.remaining_fraction),
            // A window with no reset scheduled states the zero time.
            ...(reset > 0 && { resetAt: reset }),
            ...namedWindowSpan(bucket.window),
          },
        ];
      }),
    );
    return windows.length === 0
      ? { unknown: 'The Antigravity CLI named no metered window.' }
      : { at, windows };
  }
  const failed = lines
    .map((line) => Schema.decodeUnknownOption(UsageErrorSchema)(line))
    .find(Option.isSome);
  return {
    unknown: `The Antigravity CLI did not report its quota: ${failed?.value.error ?? (result.stderr.trim() || result.end._tag)}`,
  };
});

/** Each binary's last answer, kept a minute while the plugin is on: the CLI
 *  is asked when someone reads the quota, and readers that ask meanwhile
 *  share one answer. */
export class AntigravityQuota extends Context.Service<
  AntigravityQuota,
  Cache.Cache<string, AgentQuota>
>()('@texra-ai/texra/tools/agentCli/AntigravityQuota') {
  static readonly layer = Layer.effect(
    AntigravityQuota,
    Cache.makeWith(readAccountQuota, {
      capacity: 4,
      timeToLive: () => Duration.minutes(1),
    }),
  );
}

const accountQuota = Effect.gen(function* () {
  const binary = yield* findAntigravityBinary;
  return binary === undefined
    ? { unknown: 'The Antigravity CLI is not installed.' }
    : yield* Cache.get(yield* AntigravityQuota, binary);
});

/** Antigravity as a tool and as a task's own agent. */
export const antigravityCli = agentCliTool(
  {
    name: ANTIGRAVITY_AGENT_NAME,
    description:
      'Spin off a Google Antigravity agent to perform code analysis, generation, or research. ' +
      "The agent runs the Antigravity CLI locally on the user's own Google sign-in and can read files, make edits, and run commands. Under Auto-approve or an all-agent-work grant every request it makes is granted; otherwise it edits files and is refused whatever it asks permission for. " +
      'Each call runs one turn.',
    schema: AntigravityInputSchema,
    label: 'Antigravity',
    threadLabel: 'Antigravity session',
    idField: 'session_id',
    store: AntigravitySessions,
    // A task's model is the CLI's own id, with or without the launch
    // reference's prefix. Any other name reaches the CLI, which refuses one
    // it lacks.
    input: ({ prompt, model, thread }) => ({
      prompt,
      model:
        model === ANTIGRAVITY_DEFAULT_MODEL
          ? null
          : model.startsWith(MODEL_REF_PREFIX)
            ? model.slice(MODEL_REF_PREFIX.length)
            : model,
      session_id: thread,
    }),
    prepare: prepareLaunch,
  },
  accountQuota,
);

/** The icons of the tool's own call and of the steps it reports as calls. */
export const ANTIGRAVITY_ICONS: Readonly<Record<string, string>> =
  Object.freeze({
    [ANTIGRAVITY_AGENT_NAME]: 'robot',
    [ANTIGRAVITY_STEP_TOOL]: 'wrench',
  });
