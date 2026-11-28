// The Claude Code hooks protocol, typed at the harness's edge
// (https://code.claude.com/docs/en/hooks): each event's JSON on stdin, and
// each event's JSON or plain text on stdout with its exit code. Every event's
// input and output schema lives here, and a hook's output is parsed here
// once. The harness defines no hook format of its own; the configuration
// that names the hooks is `./hookConfig`'s.

// Third-party imports
import { Predicate, Result, Schema, Struct } from 'effect';

// Local imports
import { safeParseJson } from '@common/parsing/safeParseJson';
import type {
  HookEvent,
  HookOutcomePayload,
  HookStatus,
} from '@shared/schemas';
import { NonNegativeIntSchema } from '@shared/schemas';
import { appendHead } from '@utils/text/appendTail';
import { firstLine } from '@utils/text/stringUtils';

// --------------------------------------------------------------------- input

const CommonInput = {
  session_id: Schema.String,
  cwd: Schema.String,
  permission_mode: Schema.Literals(['default', 'bypassPermissions']),
  agent_id: Schema.optional(Schema.String),
  agent_type: Schema.optional(Schema.String),
};

/** Each event's stdin, as the reference names its fields. The harness keeps
 *  no transcript file, so `transcript_path` is not sent. */
const HookInputSchema = Schema.Union([
  Schema.Struct({
    ...CommonInput,
    hook_event_name: Schema.Literal('SessionStart'),
    source: Schema.Literal('startup'),
    model: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    ...CommonInput,
    hook_event_name: Schema.Literal('UserPromptSubmit'),
    prompt: Schema.String,
  }),
  Schema.Struct({
    ...CommonInput,
    hook_event_name: Schema.Literal('PreToolUse'),
    tool_name: Schema.String,
    tool_input: Schema.Unknown,
    tool_use_id: Schema.String,
  }),
  Schema.Struct({
    ...CommonInput,
    hook_event_name: Schema.Literal('PostToolUse'),
    tool_name: Schema.String,
    tool_input: Schema.Unknown,
    tool_response: Schema.Unknown,
    tool_use_id: Schema.String,
    duration_ms: Schema.optional(NonNegativeIntSchema),
  }),
  Schema.Struct({
    ...CommonInput,
    hook_event_name: Schema.Literal('Stop'),
    stop_hook_active: Schema.Boolean,
    last_assistant_message: Schema.String,
  }),
  Schema.Struct({
    ...CommonInput,
    hook_event_name: Schema.Literal('SubagentStop'),
    stop_hook_active: Schema.Boolean,
    agent_id: Schema.String,
    agent_type: Schema.String,
    last_assistant_message: Schema.String,
  }),
]);
/** One event's input, as the harness builds it and a hook reads it on
 *  stdin as JSON. */
export type HookInput = typeof HookInputSchema.Encoded;

// -------------------------------------------------------------------- output

/**
 * The output fields the reference defines and this build does not act on,
 * by where they are written: still validated, so a hook that sets one is
 * told it was ignored, in this order (`setIn`).
 */
const NOT_ACTED_ON = {
  common: {
    stopReason: Schema.optional(Schema.String),
    suppressOutput: Schema.optional(Schema.Boolean),
    terminalSequence: Schema.optional(Schema.String),
  },
  SessionStart: {
    initialUserMessage: Schema.optional(Schema.String),
    sessionTitle: Schema.optional(Schema.String),
    watchPaths: Schema.optional(Schema.Array(Schema.String)),
    reloadSkills: Schema.optional(Schema.Boolean),
  },
  UserPromptSubmit: {
    sessionTitle: Schema.optional(Schema.String),
    suppressOriginalPrompt: Schema.optional(Schema.Boolean),
  },
  PostToolUse: {
    updatedToolOutput: Schema.optional(Schema.Unknown),
    updatedMCPToolOutput: Schema.optional(Schema.Unknown),
    classifierContext: Schema.optional(Schema.String),
  },
} as const;

/** The fields of `fields` that `output` sets. */
const setIn = <F extends Schema.Struct.Fields>(
  fields: F,
  output: { readonly [K in keyof F]?: unknown } | undefined,
): string[] =>
  Struct.keys(fields).filter((field) => output?.[field] !== undefined);

const CommonOutput = {
  continue: Schema.optional(Schema.Boolean),
  systemMessage: Schema.optional(Schema.String),
  ...NOT_ACTED_ON.common,
};

const specific = <E extends HookEvent, const F extends Schema.Struct.Fields>(
  event: E,
  fields: F,
) =>
  Schema.optional(
    Schema.Struct({ hookEventName: Schema.Literal(event), ...fields }),
  );

const StopOutput = <E extends 'Stop' | 'SubagentStop'>(event: E) =>
  Schema.Struct({
    ...CommonOutput,
    decision: Schema.optional(Schema.Literal('block')),
    reason: Schema.optional(Schema.String),
    hookSpecificOutput: specific(event, {
      additionalContext: Schema.optional(Schema.String),
    }),
  });

/** Each event's stdout JSON. */
const HookOutputSchemas = {
  SessionStart: Schema.Struct({
    ...CommonOutput,
    hookSpecificOutput: specific('SessionStart', {
      additionalContext: Schema.optional(Schema.String),
      ...NOT_ACTED_ON.SessionStart,
    }),
  }),
  UserPromptSubmit: Schema.Struct({
    ...CommonOutput,
    decision: Schema.optional(Schema.Literal('block')),
    reason: Schema.optional(Schema.String),
    hookSpecificOutput: specific('UserPromptSubmit', {
      additionalContext: Schema.optional(Schema.String),
      ...NOT_ACTED_ON.UserPromptSubmit,
    }),
  }),
  PreToolUse: Schema.Struct({
    ...CommonOutput,
    // Deprecated for this event; `approve`/`block` read as allow/deny.
    decision: Schema.optional(Schema.Literals(['approve', 'block'])),
    reason: Schema.optional(Schema.String),
    hookSpecificOutput: specific('PreToolUse', {
      permissionDecision: Schema.optional(
        Schema.Literals(['allow', 'deny', 'ask', 'defer']),
      ),
      permissionDecisionReason: Schema.optional(Schema.String),
      updatedInput: Schema.optional(Schema.JsonObject),
      additionalContext: Schema.optional(Schema.String),
    }),
  }),
  PostToolUse: Schema.Struct({
    ...CommonOutput,
    decision: Schema.optional(Schema.Literal('block')),
    reason: Schema.optional(Schema.String),
    hookSpecificOutput: specific('PostToolUse', {
      additionalContext: Schema.optional(Schema.String),
      ...NOT_ACTED_ON.PostToolUse,
    }),
  }),
  Stop: StopOutput('Stop'),
  SubagentStop: StopOutput('SubagentStop'),
} as const satisfies Record<HookEvent, Schema.Top>;

/** `json` decoded against `event`'s output `schema`, or why it does not
 *  match. */
const decodeOutput = <A>(
  event: HookEvent,
  schema: Schema.Codec<A, unknown>,
  json: unknown,
): Result.Result<A, string> =>
  Result.mapError(
    Schema.decodeUnknownResult(schema)(json),
    (error) =>
      `its output does not match the ${event} output: ${error.message}`,
  );

/** How a hook process ended, as the runner saw it. */
export type HookRun =
  | {
      readonly kind: 'exited';
      /** Null when a signal it was not sent by the runner ended it. */
      readonly exitCode: number | null;
      readonly stdout: string;
      readonly stderr: string;
      /** The runner stopped reading before the output ended. */
      readonly cut: boolean;
    }
  | { readonly kind: 'timeout' }
  | { readonly kind: 'unstartable'; readonly message: string };

/** What reading a run depends on in the input the hook was given: its
 *  event, and for a stop whether a block already continued the run. */
type HookAsked = Pick<HookInput, 'hook_event_name'> & {
  readonly stop_hook_active?: boolean;
};

/** What one hook invocation does in v1, before it is recorded (the
 *  recorded fields are `HookOutcomePayloadSchema`'s). */
interface HookVerdict extends Pick<
  HookOutcomePayload,
  'decision' | 'reason' | 'updatedInput' | 'context' | 'ignored'
> {
  readonly status: HookStatus;
  /** A message the hook shows the user. */
  readonly systemMessage: string | null;
  /** Why the invocation had no effect, or what it asked for in vain: logged
   *  at warn level, never dropped. */
  readonly warning: string | null;
}

/** What output that decoded says, before the exit code is read. */
type HookEffect = Omit<HookVerdict, 'status' | 'warning'>;

/** `PreToolUse`'s deprecated top-level decisions, as the reference maps them. */
const DEPRECATED_DECISIONS = { approve: 'allow', block: 'deny' } as const;

/** The answer of a hook that said nothing about a call. */
const NO_ANSWER: Pick<HookVerdict, 'decision' | 'reason' | 'updatedInput'> =
  Object.freeze({ decision: null, reason: null, updatedInput: null });

/** The reference's cap on what one hook adds to the model's context. */
const CONTEXT_MAX = 10_000;

const capped = (context: string | null) =>
  context === null ? null : appendHead('', context, CONTEXT_MAX);

const joined = (parts: readonly (string | undefined)[]) => {
  const text = parts
    .filter((part): part is string => part !== undefined && part !== '')
    .join('\n');
  return text === '' ? null : text;
};

const SECOND_BLOCK =
  'a second block in a row (blocking a stop a block continued)';

/**
 * Whether a stop's block continues the run, and with what: a stop that ends
 * a turn a block opened (`stop_hook_active`) is not blocked again, which is
 * what bounds the loop; its block is named as ignored instead.
 */
function stopBlock(
  asked: HookAsked,
  reason: string,
  ignored: string[],
): string | null {
  if (asked.stop_hook_active !== true) return reason;
  // Exit 2 with a JSON block reaches here twice; it is one thing ignored.
  if (!ignored.includes(SECOND_BLOCK)) ignored.push(SECOND_BLOCK);
  return null;
}

/** What output that parsed says, once it decodes against its event's
 *  output, or why it does not. */
function effectOf(
  asked: HookAsked,
  json: unknown,
): Result.Result<HookEffect, string> {
  const event = asked.hook_event_name;
  const ignored: string[] = [];
  let answer = NO_ANSWER;
  let context: string | null = null;
  let output: (typeof HookOutputSchemas)[HookEvent]['Type'];
  switch (event) {
    case 'PreToolUse': {
      const read = decodeOutput(event, HookOutputSchemas.PreToolUse, json);
      if (Result.isFailure(read)) return Result.fail(read.failure);
      const pre = (output = read.success);
      const hso = pre.hookSpecificOutput;
      const said =
        hso?.permissionDecision ??
        (pre.decision && DEPRECATED_DECISIONS[pre.decision]);
      // `defer` leaves the call to the approval policy, as no answer does.
      const decision = said === undefined || said === 'defer' ? null : said;
      answer = {
        decision,
        reason:
          hso?.permissionDecisionReason ??
          pre.reason ??
          (decision === 'deny' ? 'Denied by a PreToolUse hook.' : null),
        updatedInput: hso?.updatedInput ?? null,
      };
      if (said === 'defer')
        ignored.push(
          'permissionDecision: "defer" (the approval policy decides)',
        );
      context = joined([hso?.additionalContext]);
      break;
    }
    case 'PostToolUse': {
      const read = decodeOutput(event, HookOutputSchemas.PostToolUse, json);
      if (Result.isFailure(read)) return Result.fail(read.failure);
      const post = (output = read.success);
      const hso = post.hookSpecificOutput;
      context = joined([
        post.decision === 'block' ? post.reason : undefined,
        hso?.additionalContext,
      ]);
      ignored.push(...setIn(NOT_ACTED_ON.PostToolUse, hso));
      break;
    }
    case 'UserPromptSubmit': {
      const read = decodeOutput(
        event,
        HookOutputSchemas.UserPromptSubmit,
        json,
      );
      if (Result.isFailure(read)) return Result.fail(read.failure);
      const prompt = (output = read.success);
      context = joined([prompt.hookSpecificOutput?.additionalContext]);
      if (prompt.decision === 'block')
        ignored.push('decision: "block" (blocking a prompt)');
      ignored.push(
        ...setIn(NOT_ACTED_ON.UserPromptSubmit, prompt.hookSpecificOutput),
      );
      break;
    }
    case 'SessionStart': {
      const read = decodeOutput(event, HookOutputSchemas.SessionStart, json);
      if (Result.isFailure(read)) return Result.fail(read.failure);
      const hso = (output = read.success).hookSpecificOutput;
      context = joined([hso?.additionalContext]);
      ignored.push(...setIn(NOT_ACTED_ON.SessionStart, hso));
      break;
    }
    case 'Stop':
    case 'SubagentStop': {
      const read: Result.Result<
        (typeof HookOutputSchemas)[typeof event]['Type'],
        string
      > =
        event === 'Stop'
          ? decodeOutput(event, HookOutputSchemas.Stop, json)
          : decodeOutput(event, HookOutputSchemas.SubagentStop, json);
      if (Result.isFailure(read)) return Result.fail(read.failure);
      const stop = (output = read.success);
      const extra = stop.hookSpecificOutput?.additionalContext;
      const reason = stop.reason ?? `A ${event} hook blocked the stop.`;
      if (stop.decision === 'block')
        context = stopBlock(
          asked,
          extra === undefined ? reason : `${reason}\n${extra}`,
          ignored,
        );
      else if (extra !== undefined)
        ignored.push('additionalContext (continuing past a stop)');
      break;
    }
  }
  return Result.succeed({
    ...answer,
    context,
    ignored: [
      ...(output.continue === false ? ['continue: false'] : []),
      ...setIn(NOT_ACTED_ON.common, output),
      ...ignored,
    ],
    systemMessage: output.systemMessage ?? null,
  });
}

const ignoredWarning = (event: HookEvent, ignored: readonly string[]) =>
  ignored.length === 0
    ? null
    : `A ${event} hook asked for ${ignored.join(', ')}, which this build does not act on yet.`;

/**
 * Read one hook run the way the reference does, for the v1 events, against
 * the input it was `asked` with: stdout that starts with `{` and ends with
 * `}` is JSON, validated against the event's schema; exit 2 blocks a tool
 * call or a stop (the prompt block is named as ignored), and a stop's block,
 * by exit 2 or `decision: "block"`, is the instruction the run continues
 * with, once (`stopBlock`); another non-zero exit with valid JSON lets the
 * JSON decide, and without it is a non-blocking failure; plain stdout is
 * context on `SessionStart` and `UserPromptSubmit` only. Context is cut to
 * `CONTEXT_MAX` characters. Malformed output (also output the runner did not
 * read to its end), a timeout and a process that never started have no
 * effect and always carry a warning.
 */
export function interpretHookRun(asked: HookAsked, run: HookRun): HookVerdict {
  const event = asked.hook_event_name;
  const none = {
    ...NO_ANSWER,
    context: null,
    ignored: [],
    systemMessage: null,
  };
  if (run.kind === 'unstartable')
    return {
      ...none,
      status: 'unstartable',
      warning: `A ${event} hook could not start: ${run.message}`,
    };
  if (run.kind === 'timeout')
    return {
      ...none,
      status: 'timeout',
      warning: `A ${event} hook timed out and was killed; its output was discarded.`,
    };
  if (run.cut)
    return {
      ...none,
      status: 'malformed',
      warning: `A ${event} hook had no effect: its output was not read to its end.`,
    };
  const text = run.stdout.trim();
  const stderr = run.stderr.trim();
  let effect: HookEffect | null = null;
  let malformed: string | undefined;
  if (text.startsWith('{') && text.endsWith('}')) {
    const json = safeParseJson(text);
    const read = Result.isFailure(json)
      ? Result.fail(`its output is not valid JSON (${json.failure.message})`)
      : effectOf(asked, json.success);
    if (Result.isSuccess(read)) effect = read.success;
    else malformed = read.failure;
  }
  if (run.exitCode === 2) {
    const ignored = [...(effect?.ignored ?? [])];
    let context = effect?.context ?? null;
    const reason =
      (effect?.decision === 'deny' ? effect.reason : null) ??
      (stderr || `A ${event} hook exited with code 2.`);
    if (event === 'PostToolUse')
      context = joined([context ?? undefined, stderr]);
    else if ((event === 'Stop' || event === 'SubagentStop') && context === null)
      context = stopBlock(
        asked,
        stderr || `A ${event} hook exited with code 2.`,
        ignored,
      );
    else if (event === 'UserPromptSubmit')
      ignored.push('exit code 2 (blocking a prompt)');
    const warnings = [
      malformed === undefined
        ? null
        : `A ${event} hook exited with code 2 and ${malformed}.`,
      event === 'SessionStart' && stderr !== ''
        ? `A SessionStart hook exited with code 2: ${firstLine(stderr)}`
        : null,
      ignoredWarning(event, ignored),
    ].filter(Predicate.isNotNull);
    return {
      status: 'blocked',
      // On `PreToolUse`, exit 2 denies whatever the output said.
      ...(event === 'PreToolUse'
        ? { decision: 'deny' as const, reason }
        : NO_ANSWER),
      updatedInput: effect?.updatedInput ?? null,
      context: capped(context),
      ignored,
      systemMessage: effect?.systemMessage ?? null,
      warning: warnings.length === 0 ? null : warnings.join(' '),
    };
  }
  if (malformed !== undefined)
    return {
      ...none,
      status: 'malformed',
      warning: `A ${event} hook had no effect: ${malformed}.`,
    };
  if (effect !== null)
    return {
      ...effect,
      context: capped(effect.context),
      status: 'ok',
      warning: ignoredWarning(event, effect.ignored),
    };
  if (run.exitCode !== 0)
    return {
      ...none,
      status: 'failed',
      warning: `A ${event} hook ${run.exitCode === null ? 'was killed by a signal' : `failed with exit code ${run.exitCode}`}${stderr ? `: ${firstLine(stderr)}` : ''}; it had no effect.`,
    };
  return {
    ...none,
    status: 'ok',
    context:
      (event === 'SessionStart' || event === 'UserPromptSubmit') && text !== ''
        ? capped(text)
        : null,
    warning: null,
  };
}
