// Node imports
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

// Third-party imports
import { Effect, LogLevel, Schema } from 'effect';

// Local imports
import {
  ensureError,
  entryLine,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import {
  logEntrySeverity,
  setLogSink,
  type LogEntry,
  type LogSink as HostLogSink,
} from '@texra-ai/worldline/node';
import {
  CLI_NDJSON_CONTRACT,
  type CliNdjsonRecord,
} from '@cli/schemas/cliOutput';

import { CliExitCode } from './exitCodes';
import {
  FATAL_ERROR_HEADLINE,
  FATAL_ERROR_REPORT_LINE,
} from '@ui/copy/fatalError';

const closed = { stdout: false, stderr: false };

type StreamKey = 'stdout' | 'stderr';

function installCliPipeErrorHandlers(): void {
  for (const key of ['stdout', 'stderr'] as const) {
    process[key].on('error', (error: NodeJS.ErrnoException) => {
      if (error.code !== 'EPIPE' && error.code !== 'ERR_STREAM_DESTROYED')
        throw error;
      closed[key] = true;
    });
  }
}

function openStream(key: StreamKey): (typeof process)[StreamKey] | undefined {
  if (closed[key]) return undefined;
  const stream = process[key];
  return stream.destroyed ? undefined : stream;
}

// CLI output is best effort: Node's stream keeps call order and buffers under
// backpressure, and the event loop stays alive until buffered writes land. A
// throw from `stream.write`, or an error reported to its callback, marks the
// stream closed; thrown on, it would bypass the command's error boundary.
// `done` runs once `text` and everything queued before it is written.
function writeRaw(key: StreamKey, text: string, done?: () => void): void {
  const stream = openStream(key);
  if (!stream) return done?.();
  try {
    stream.write(text, (error) => {
      if (error) closed[key] = true;
      done?.();
    });
  } catch {
    closed[key] = true;
    done?.();
  }
}

// For the exit edges: `process.exit` drops what an asynchronous pipe still
// buffers.
const writeRawAndWait = (key: StreamKey, text: string): Effect.Effect<void> =>
  Effect.callback<void>((resume) =>
    writeRaw(key, text, () => resume(Effect.void)),
  );

export function writeTextStdout(text: string): void {
  writeRaw('stdout', `${text}\n`);
}

export function writeRawStdout(text: string): void {
  writeRaw('stdout', text);
}

export function writeRawStderr(text: string): void {
  writeRaw('stderr', text);
}

/** Return the current stderr width without exposing the process stream. */
export function getStderrColumns(): number | undefined {
  return process.stderr.columns;
}

/** Return the current stdout width without exposing the process stream. */
export function getStdoutColumns(): number | undefined {
  return process.stdout.columns;
}

export function writeTextStderr(text: string): void {
  writeRaw('stderr', `${text}\n`);
}

export function writeTextStderrAndWait(text: string): Effect.Effect<void> {
  return writeRawAndWait('stderr', `${text}\n`);
}

/** Wait until every write queued on `stream` before this call has completed. */
export function flush(stream: StreamKey): Effect.Effect<void> {
  return writeRawAndWait(stream, '');
}

/** Write a caught error's human-readable message to stderr. */
export function writeErrorStderr(error: unknown): void {
  writeTextStderr(toErrorMessage(error));
}

/** A CLI entry's one run threw: `cause` is what it threw, reported as is. */
class CliEntryCrashed extends Schema.TaggedError<CliEntryCrashed>()(
  'CliEntryCrashed',
  { cause: Schema.Defect() },
) {}

/**
 * A process entry's one run: `body` answers the exit code. Whatever it throws
 * is an unexpected crash, since usage errors and classified run failures end
 * in an exit code inside it: the crash is worded on stderr, under `label` or,
 * when `isBug` says so, as every host words a fatal error, and the process
 * exits with the agent-error code.
 *
 * The process owns its diagnostic sink from here: the harness's console
 * fallback sends DEBUG and INFO to stdout, where under `--output-format
 * ndjson` a line would break the stream. Until the argv is parsed,
 * diagnostics go to stderr at the default level; `cliCommand`'s launch then
 * installs the sink at the level the context decides (`--quiet`,
 * `--verbose`) for the command's whole life.
 */
export function runCliEntry(
  label: string,
  body: () => Promise<number>,
  isBug?: (error: unknown) => boolean,
): Effect.Effect<void> {
  return Effect.tryPromise({
    try: async () => {
      setLogSink(stderrDiagnosticSink('Warn'), { trusted: true });
      installCliPipeErrorHandlers();
      process.exitCode = await body();
    },
    catch: (cause) => new CliEntryCrashed({ cause }),
  }).pipe(
    Effect.catch(({ cause: error }) =>
      Effect.sync(() => {
        const bug = isBug?.(error) ?? false;
        const headline = bug ? FATAL_ERROR_HEADLINE : `${label} failed`;
        writeTextStderr(`${headline}: ${toErrorMessage(error)}`);
        if (bug) writeTextStderr(FATAL_ERROR_REPORT_LINE);
        process.exitCode = CliExitCode.AgentError;
      }),
    ),
  );
}

/** A prompt on the terminal got no answer: the input ended or readline
 *  failed. */
export class CliPromptFailed extends Schema.TaggedError<CliPromptFailed>()(
  'CliPromptFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * Ask one question on stdin. The readline interface is the foreign edge and is
 * wrapped exactly once here: acquire opens it, use awaits the answer or the
 * end of the input, and release closes it on success, failure and
 * interruption alike.
 */
export function askCliQuestion(
  question: string,
  options: {
    /** Hide the typed answer: readline's echo goes to a swallowing sink and
     *  the question is written straight to stderr instead. */
    readonly hidden?: boolean;
  } = {},
): Effect.Effect<string, CliPromptFailed> {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      // When stdin is a file it has no `ref`.
      const input: NodeJS.ReadableStream & { ref?: () => void } = process.stdin;
      // Ink releases its ownership of stdin with `unref()` when a TUI exits.
      // A following readline prompt must acquire its own live handle or Node
      // can terminate while the caller is still awaiting the answer.
      input.ref?.();
      if (options.hidden) writeRawStderr(question);
      return createInterface({
        input,
        output: options.hidden
          ? // Swallow readline's echo so the typed secret never reaches the terminal.
            new Writable({ write: (_chunk, _encoding, callback) => callback() })
          : process.stderr,
        // A swallowing non-TTY output would otherwise leave stdin in canonical
        // mode, where the TTY driver echoes the secret itself.
        ...(options.hidden ? { terminal: true } : {}),
      });
    }),
    (prompt) =>
      Effect.raceFirst(
        Effect.tryPromise({
          try: () => prompt.question(options.hidden ? '' : question),
          catch: (cause) =>
            new CliPromptFailed({ message: ensureError(cause).message, cause }),
        }),
        // readline leaves a pending question unanswered for good when its
        // input ends (Ctrl-D, a closed pipe); its `close` is the answer. It
        // takes Ctrl-C from the terminal as a key, which ends the command
        // as the signal would.
        Effect.callback<never, CliPromptFailed>((resume) => {
          prompt.once('SIGINT', () => {
            if (!options.hidden) writeRawStderr('\n');
            resume(Effect.interrupt);
          });
          prompt.once('close', () =>
            resume(
              Effect.fail(
                new CliPromptFailed({
                  message: 'The input ended before an answer.',
                }),
              ),
            ),
          );
        }),
      ),
    (prompt) =>
      Effect.sync(() => {
        prompt.close();
        if (options.hidden) writeRawStderr('\n');
      }),
  );
}

/**
 * Ask a yes-or-no question on stdin, with the `[Y/n]` or `[y/N]` hint its
 * default decides. An empty answer takes the default; any other answer is
 * yes only when it is `y` or `yes`, in any case.
 */
export function confirmCliQuestion(
  question: string,
  options: { readonly default: boolean },
): Effect.Effect<boolean, CliPromptFailed> {
  return askCliQuestion(
    `${question} ${options.default ? '[Y/n]' : '[y/N]'} `,
  ).pipe(
    Effect.map((answer) => {
      const trimmed = answer.trim();
      return trimmed === '' ? options.default : /^y(es)?$/i.test(trimmed);
    }),
  );
}

/**
 * The process's diagnostic sink at `minimumLogLevel`, the level the
 * context decided from argv: each entry at that level or above on stderr,
 * as `[channel] message`, so stdout stays the command's result. The
 * runtime drops an `Effect.log*` below the level before it gets here; the
 * sink applies it to the fiberless writes too. `None` (`--quiet`) writes
 * nothing. A command keeps this sink for its whole life; the chat replaces
 * it with {@link silentLogSink} while Ink owns the terminal.
 */
export function stderrDiagnosticSink(
  minimumLogLevel: LogLevel.LogLevel,
): HostLogSink {
  return Object.freeze({
    write(entry: LogEntry) {
      if (
        minimumLogLevel === 'None' ||
        LogLevel.isLessThan(logEntrySeverity(entry.level), minimumLogLevel)
      )
        return;
      writeTextStderr(entryLine(entry));
    },
  });
}

/** The sink of a surface that owns the terminal (the chat's Ink frame) or
 *  whose own output reports every failure (`texra doctor`). */
export const silentLogSink: HostLogSink = Object.freeze({
  write: () => undefined,
});

/** Set once an NDJSON record fails to serialize or write: the records after
 *  it would describe a stream with a hole in it, so none are written. */
let ndjsonClosed = false;

/** Write one public NDJSON record to stdout, stamped with the time it is
 *  written (`ts`) and the contract. */
export function writeNdjsonStdout(record: CliNdjsonRecord): void {
  if (ndjsonClosed) return;
  const stream = openStream('stdout');
  if (!stream) return;
  try {
    stream.write(
      // Appended, never prepended: line-oriented consumers anchor on the
      // record's leading `{"kind":`.
      `${JSON.stringify({ ...record, ts: new Date().toISOString(), contract: CLI_NDJSON_CONTRACT })}\n`,
      (error) => {
        if (error) closed.stdout = true;
      },
    );
  } catch (error) {
    // Closed first, so this report cannot re-enter the broken output. A
    // malformed record is a producer's bug and must not pass without a trace.
    ndjsonClosed = true;
    writeTextStderr(
      `[warn] [cli.output] An NDJSON record could not be written; NDJSON output is closed for the rest of this process: ${toErrorMessage(error)}`,
    );
  }
}
