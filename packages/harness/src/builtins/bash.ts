// Third-party imports
import { Clock, Duration, Effect, Schema, type Scope } from 'effect';

// Local imports
import type { AgentTrace } from '@shared/session/agentTrace';
import { TOOL_RESULT_TRUNCATION } from '@tools/core/toolResultText';
import { ToolContext } from '@tools/core/ToolTypes';
import {
  BACKGROUND_OUTPUT,
  BASH_BACKGROUND_LOG_CAP_CHARS,
  bashErrorDelivery,
  bashResultDelivery,
  type BackgroundBashCall,
} from '@builtins/bashDelivery';
import { launchProcessChild } from '@agent/runtime/processRun';
import type { ProcessTurn } from '@tools/externalAgent';
import { BASH_TOOL_DEFAULT_TIMEOUT_MS } from '@shared/toolUse';
import {
  exitFailure,
  processExit,
  ToolError,
  type ProcessOutputStream,
  type RunId,
  type ToolResult,
} from '@shared/schemas';
import {
  Settings,
  type SettingsStores,
  type StateReadFailed,
} from '@shared/config/settings';
import {
  GIT_AUTHOR_EMAIL_SETTING,
  GIT_AUTHOR_NAME_SETTING,
  GIT_MARK_COMMITS_SETTING,
} from '@shared/state/stateSettings';
import { executed } from '@tools/core/result';
import {
  formatCount,
  formatWallTime,
  previewLabel,
  stripControlCharacters,
} from '@utils/text/stringUtils';
import { executeCommand } from '@utils/system/execUtils';
import { elidedNote, headTail } from '@utils/text/appendTail';

// Local file imports
import { defineTool } from '@tools/core/definition';
import { nullishWithDefault, optionalInput } from '@tools/core/inputSchema';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/**
 * A foreground stream's first and last characters, kept as it arrives so a
 * long command needs no buffer of its whole output, and the text they show:
 * the whole stream when the two windows cover it, else both ends around a
 * note of how much was left out; `null` when nothing but whitespace arrived.
 * Whitespace at either end of the stream takes no room in either window:
 * leading whitespace is dropped, and trailing whitespace waits, in a window
 * of its own, until something else follows it.
 */
function boundedOutput(streamName: ProcessOutputStream) {
  const window = headTail(TOOL_RESULT_TRUNCATION);
  let pending: ReturnType<typeof headTail> | undefined;
  let started = false;
  return {
    append(chunk: string): void {
      const text = started ? chunk : chunk.trimStart();
      const content = text.trimEnd();
      if (content) {
        if (pending) {
          const held = pending.read();
          window.append(held.head);
          if (held.elided > 0) window.skip(held.elided);
          window.append(held.tail);
          pending = undefined;
        }
        window.append(content);
        started = true;
      }
      if (text.length > content.length) {
        pending ??= headTail(TOOL_RESULT_TRUNCATION);
        pending.append(text.slice(content.length));
      }
    },
    text(): string | null {
      if (!started) return null;
      const { head, tail, elided } = window.read();
      return elided > 0
        ? `${head}\n\n${elidedNote(elided, streamName)}\n\n${tail}`
        : head + tail;
    },
  };
}

/** The longest `timeout` a call may ask for (ms). */
const BASH_TOOL_MAX_TIMEOUT_MS = 600_000;

/** `ms` as the timeout description words it: `600,000 ms / 10 min`. */
const timeoutWords = (ms: number) =>
  `${formatCount(ms)} ms / ${ms / 60_000} min`;

const BashInputSchema = Schema.Struct({
  command: Schema.String,
  description: optionalInput(
    Schema.String,
    'A short description of what the command does, in 5-10 words (e.g. "Run the unit tests"). It names the call in the transcript and the background task list. Execution ignores it.',
  ),
  timeout: nullishWithDefault(
    Schema.Int.check(
      Schema.isBetween({ minimum: 1000, maximum: BASH_TOOL_MAX_TIMEOUT_MS }),
    ),
    BASH_TOOL_DEFAULT_TIMEOUT_MS,
    `Timeout in milliseconds (max ${timeoutWords(BASH_TOOL_MAX_TIMEOUT_MS)}, default ${timeoutWords(BASH_TOOL_DEFAULT_TIMEOUT_MS)}).`,
  ),
  run_in_background: nullishWithDefault(
    Schema.Boolean,
    false,
    'Run the command in the background. Defaults to false and is ignored in one-shot runs. Returns immediately with a run ID and delivers the result as a follow-up when complete. Still bounded by `timeout`.',
  ),
});

type BashInput = typeof BashInputSchema.Type;

/**
 * The git identity a shell command runs with, so a `git commit` the agent
 * runs carries it. Read from the calling session's settings at each launch,
 * not once for the process: a process holding several projects attributes
 * each project's commits by that project's own setting. Empty when commit
 * marking is off or no identity is named, so git's own identity applies.
 */
const gitAuthorEnv = Effect.fn('BashTool.gitAuthorEnv')(function* (
  settings: SettingsStores,
): Effect.fn.Return<Record<string, string>, StateReadFailed> {
  if (!(yield* Settings.get(settings, GIT_MARK_COMMITS_SETTING))) return {};
  const name = yield* Settings.get(settings, GIT_AUTHOR_NAME_SETTING);
  const email = yield* Settings.get(settings, GIT_AUTHOR_EMAIL_SETTING);
  if (name === undefined || email === undefined) return {};
  return {
    GIT_AUTHOR_NAME: name,
    GIT_AUTHOR_EMAIL: email,
    GIT_COMMITTER_NAME: name,
    GIT_COMMITTER_EMAIL: email,
  };
});

/**
 * A background command writes its live log and keeps the excerpt its
 * parent will read in one pass. The process run owns registration, the
 * final check for failed writes and delivery to the parent.
 */
function backgroundBashTurn(params: {
  runId: RunId;
  call: BackgroundBashCall;
  timeoutMs: number;
  cwd: string | undefined;
  /** The project's agent-commit identity ({@link gitAuthorEnv}). */
  env: Record<string, string>;
  logger: AgentTrace;
}): ProcessTurn {
  const { runId, call, logger } = params;
  const { command } = call;
  const streams = {
    stdout: headTail(BACKGROUND_OUTPUT),
    stderr: headTail(BACKGROUND_OUTPUT),
  };
  const recorded = { stdout: 0, stderr: 0 };
  let capped = false;
  const record = Effect.fnUntraced(function* (
    stream: ProcessOutputStream,
    chunk: string,
  ) {
    if (
      !capped &&
      recorded.stdout + recorded.stderr + chunk.length >
        BASH_BACKGROUND_LOG_CAP_CHARS
    ) {
      capped = true;
      yield* logger.warn(
        `[Stream log truncated at ${formatCount(BASH_BACKGROUND_LOG_CAP_CHARS)} characters: each stream's first ${formatCount(BACKGROUND_OUTPUT.head)} characters are still recorded, and its last ${formatCount(BACKGROUND_OUTPUT.tail)} when the command ends]`,
      );
    }
    // Even when the other stream used up the cap, record this one's head.
    const head = streams[stream].append(chunk);
    const text = capped ? head : chunk;
    if (capped && !head) return;
    recorded[stream] += text.length;
    yield* logger.output(stream, text);
  }, Effect.uninterruptible);
  const recordTails = Effect.gen(function* () {
    if (!capped) return;
    for (const stream of ['stdout', 'stderr'] as const) {
      const { head, tail, elided } = streams[stream].read();
      // The tail starts at head.length + elided. A negative gap means
      // its first characters were already written before the cap.
      const gap = head.length + elided - recorded[stream];
      const text = tail.slice(Math.max(0, -gap));
      if (text)
        yield* logger.emit({
          type: 'process.output',
          stream,
          text,
          ...(gap > 0 ? { elided: gap } : {}),
        });
    }
  });

  const run = Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const result = yield* executeCommand(command, {
      cwd: params.cwd,
      env: params.env,
      projectEnv: true,
      timeout: params.timeoutMs,
      // A stop interrupts this call: its release signals the shell's whole
      // process group, so no backgrounded job or piped child is left.
      output: {
        stdout: (chunk) => record('stdout', chunk),
        stderr: (chunk) => record('stderr', chunk),
        maxChars: Infinity,
      },
    }).pipe(Effect.ensuring(recordTails));
    const wallTimeMs = (yield* Clock.currentTimeMillis) - startedAt;
    // `executeCommand` never fails on a non-zero exit: it answers how the
    // command ended, which the run's end reads as its failure, its output
    // still delivered. Only an exit has a code.
    const exit = processExit(result.end);
    return {
      report: bashResultDelivery(runId, call, wallTimeMs, exit, streams),
      exit,
    };
  });

  return {
    run,
    reportError: (error) => bashErrorDelivery(runId, call, error),
  };
}

const executeBashTool = Effect.fn('executeBashTool')(function* (
  input: BashInput,
) {
  const toolCall = yield* ToolContext;

  // A background shell delivers its result as a follow-up message; a
  // one-shot run has no later turn to take it, so there the command runs in
  // the foreground under the same `timeout`, as a script and an agent do.
  if (input.run_in_background && toolCall.canReceiveReplies) {
    return yield* executeBackground(toolCall, input);
  }

  const result = yield* executeForeground(
    input.command,
    input.timeout,
    toolCall,
  );
  return input.run_in_background && result.status === 'executed'
    ? {
        ...result,
        output: `This run is one-shot, so the command ran in the foreground: no later turn would read a follow-up.\n\n${result.output}`,
      }
    : result;
});

const executeForeground = Effect.fn('BashTool.executeForeground')(function* (
  command: string,
  timeoutMs: number,
  toolCall: ToolContext['Service'],
): Effect.fn.Return<ToolResult, Error, Scope.Scope | ChildProcessSpawner> {
  const stdout = boundedOutput('stdout');
  const stderr = boundedOutput('stderr');
  const shown = (window: ReturnType<typeof boundedOutput>) => (chunk: string) =>
    Effect.andThen(
      Effect.sync(() => window.append(chunk)),
      toolCall.emit(chunk),
    );
  const startedAt = yield* Clock.currentTimeMillis;
  const result = yield* executeCommand(command, {
    cwd: toolCall.env.cwd,
    env: yield* gitAuthorEnv(toolCall.env.roots),
    projectEnv: true,
    timeout: timeoutMs,
    // The string command form gets shell teardown: interruption and
    // timeout signal the whole process group so piped children and
    // backgrounded jobs are torn down.
    output: {
      stdout: shown(stdout),
      stderr: shown(stderr),
      maxChars: Infinity,
    },
  });
  // Spawn/cancellation diagnostics can come from executeCommand itself
  // rather than either subprocess stream, so retain those as a fallback.
  const retainedStdout = stdout.text() ?? result.stdout;
  const retainedStderr = stderr.text() ?? result.stderr;

  if (result.end._tag === 'TimedOut') {
    const parts: string[] = [
      `Foreground command timed out after ${Duration.format(Duration.millis(timeoutMs))}.`,
    ];
    if (retainedStdout) parts.push(`<stdout>${retainedStdout}</stdout>`);
    if (retainedStderr) parts.push(`<stderr>${retainedStderr}</stderr>`);
    return yield* new ToolError(parts.join('\n'));
  }

  const elapsedMs = (yield* Clock.currentTimeMillis) - startedAt;
  const duration = formatWallTime(elapsedMs);

  if (result.success) {
    const preview = previewLabel(command);
    return executed(
      retainedStdout,
      `Executed: ${preview} (exit 0, ${duration})`,
    );
  }
  // Many CLI tools write errors to stdout, not stderr
  const errorOutput =
    [retainedStderr, retainedStdout].filter(Boolean).join('\n') ||
    'No error output available';
  return yield* new ToolError(
    `Command failed (${exitFailure(processExit(result.end))}, ${duration}): ${errorOutput}`,
  );
});

const executeBackground = Effect.fn('BashTool.executeBackground')(function* (
  call: ToolContext['Service'],
  input: BashInput,
) {
  const { command } = input;
  const preview = previewLabel(command);
  const env = yield* gitAuthorEnv(call.env.roots);
  // The durable record states only what a shell command has: no run mode,
  // no model. The run's name reaches terminals (the task list): no control
  // characters.
  const runId = yield* launchProcessChild({
    identity: { kind: 'process', tool: 'bash' },
    config: { name: 'bash', instruction: command },
    description: stripControlCharacters(
      input.description?.trim() || command,
      ' ',
    ).trim(),
    turn: ({ logger, runId }) =>
      backgroundBashTurn({
        runId,
        call: input,
        timeoutMs: input.timeout,
        cwd: call.env.cwd,
        env,
        logger,
      }),
  });
  return executed(
    [
      `Command launched in background.`,
      `Run ID: ${runId}`,
      'Result arrives automatically as a follow-up message when complete.',
      `To read its output so far (works while it runs): executions tool with path=/executions/${runId}/output`,
      `To wait for it: executions tool with path=/executions/${runId} action=wait`,
    ].join('\n'),
    `Launched background: ${preview}`,
  );
});

export const BashTool = defineTool({
  name: 'bash',
  description: `Run a shell command with an optional \`timeout\` in milliseconds, including with \`run_in_background: true\`. The working directory is \`$PROJECT_DIR\` and its basename is \`$PROJECT_NAME\`. Foreground calls return stdout or fail with available stderr and stdout. Long output keeps the first ${formatCount(TOOL_RESULT_TRUNCATION.head)} and last ${formatCount(TOOL_RESULT_TRUNCATION.tail)} characters. Background output arrives as a follow-up. One-shot runs always wait.`,
  schema: BashInputSchema,
  // The command this call runs; the loop gets it approved before the body.
  command: (input: BashInput) => input.command,
  execute: executeBashTool,
});
