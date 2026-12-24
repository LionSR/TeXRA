import * as os from 'node:os';
import * as path from 'node:path';

import {
  Deferred,
  Duration,
  Effect,
  Fiber,
  Option,
  Ref,
  Result,
  Schema,
  Stream,
} from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as CommandLine from 'effect/process/CommandLine';

import { withLogChannel } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { inheritedEnv, inheritedProjectEnv } from '@utils/system/envFlags';
import { IS_WINDOWS, withCommandDirs } from '@utils/system/platformPaths';
import { argvCommand } from '@utils/system/windowsCommandLine';
import { appendTail } from '@utils/text/appendTail';
import type {
  ChildProcessHandle,
  ChildProcessSpawner,
  ExitCode,
} from 'effect/process/ChildProcessSpawner';
import type { PlatformError } from 'effect/PlatformError';

/** How a command ended. */
export type ExecEnd =
  | { readonly _tag: 'Exited'; readonly code: number }
  | { readonly _tag: 'TimedOut' }
  /** A stream passed `limit`, the decoded characters the call allowed it. */
  | {
      readonly _tag: 'LimitExceeded';
      readonly stream: 'stdout' | 'stderr';
      readonly limit: number;
    }
  /** It could not start: no cwd, a missing program, a refused spawn. */
  | { readonly _tag: 'NotStarted' }
  /** It started but has no exit code of its own: it died by a signal, or
   *  its output could not be read. `stderr` says which. */
  | { readonly _tag: 'NoExit' };

/** What `executeCommand` answers. */
export interface ExecResult {
  /** It exited with code 0. */
  readonly success: boolean;
  /** Empty or whitespace-only output is normalized to the empty string. */
  readonly stdout: string;
  /** Normalized as `stdout` is. */
  readonly stderr: string;
  readonly end: ExecEnd;
}

const CHANNEL = 'execUtils';

/** SIGTERM to SIGKILL escalation for every teardown the scope runs, one
 *  grace for every child process. */
const FORCE_KILL_AFTER = Duration.seconds(5);
/** Decoded characters a command's output stream may carry before the
 *  command is stopped, unless the call sets its own (`CommandOutput`). */
const MAX_OUTPUT_CHARS = 100_000_000;
/**
 * A POSIX shell's script around `command`: a sentinel reading the lifeline
 * on fd 3, then the command in a subshell, so a `wait` in it does not wait
 * on the sentinel. The sentinel kills the group when the lifeline ends
 * without a line (this process died) and exits quietly when it reads one
 * ({@link releaseLifeline}, sent once the command's stdout and stderr have
 * closed). Once the command's subshell returns the shell closes its own
 * copies of those streams, so they close when the last background job
 * holding them exits, and waits for the sentinel: a job backgrounded with
 * `&` stays covered for as long as this process waits on its output. The
 * shell reaps the sentinel itself: an orphaned one would stay in the
 * process group as a zombie until init reaps it, and the spawner's teardown
 * waits for the group to empty (seconds per command under a slow-reaping
 * init). A project's own machine (`WorkspaceRoots.machine`) may pass no fd 3:
 * the command then runs without a sentinel, which would read the missing
 * descriptor as this process's end. The command starts on line 2, so the
 * shell's error messages number its lines as before.
 */
const withLifeline = (command: string): string =>
  '{ true <&3; } 2>/dev/null && { (read x <&3 || kill -s KILL 0) >/dev/null 2>&1 & _lifeline_pid=$!; exec 3<&-; }; (\n' +
  `${command}\n)\n` +
  '_command_status=$?; exec >/dev/null 2>&1; wait $_lifeline_pid; exit $_command_status\n';

/**
 * Sends {@link withLifeline}'s sentinel its line and ends the lifeline, so the
 * sentinel exits without killing the group and the shell can exit. A command
 * with no lifeline (the array form, Windows) has no fd 3, and the spawner
 * hands back a sink that discards the line. A failed write means the sentinel
 * is already gone; the exit code then says how the shell ended.
 */
const releaseLifeline = (handle: ChildProcessHandle): Effect.Effect<void> =>
  Stream.make(new TextEncoder().encode('\n')).pipe(
    Stream.run(handle.getInputFd(3)),
    Effect.ignore({
      log: 'Warn',
      message: "Could not release a shell command's lifeline",
    }),
    withLogChannel(CHANNEL),
  );

/**
 * The complete environment a command runs with: the inherited one on the
 * extended PATH, the caller's overrides, and the project context an agent
 * orients by; a command that runs in no project sees none.
 */
function commandEnv(
  inherited: Record<string, string>,
  project: string | null,
  envOverrides: Record<string, string> | undefined,
): Effect.Effect<Record<string, string | undefined>> {
  // withCommandDirs, not a bare `env.PATH =`: on Windows the copy of
  // `process.env` carries the variable as `Path`, so assigning `PATH` would
  // leave both spellings on the environment handed to the shell, and the one
  // the shell resolves against is then undefined. An undefined value is
  // left off the child's environment.
  return withCommandDirs({
    ...inherited,
    ...envOverrides,
    PROJECT_DIR: project ?? undefined,
    PROJECT_NAME: project === null ? undefined : path.basename(project),
  });
}

function execResult(stdout: string, stderr: string, end: ExecEnd): ExecResult {
  return {
    success: end._tag === 'Exited' && end.code === 0,
    stdout: stdout.trim(),
    stderr: stderr.trim(),
    end,
  };
}

/** How {@link executeCommand} runs one command. */
export interface ExecuteCommandBaseOptions {
  /** Variables set over the inherited environment for this command. */
  readonly env?: Record<string, string>;
  /** Inherit the project's `.env` too (`inheritedProjectEnv`): only for a
   *  command the run's approval policy let through. */
  readonly projectEnv?: true;
  /** Milliseconds; undefined or `<= 0` sets no deadline. */
  readonly timeout?: number;
  /**
   * Working directory for the command, and the `PROJECT_DIR` the child sees.
   *
   * Required — not optional — so every caller names the root it holds (a run's
   * session roots, a tool call's `roots.workspace`, the host's roots at
   * command entry) instead of the command reaching for an ambient one.
   * `undefined` is the honest answer only where the caller itself
   * has no folder, and it fails the run the same way the ambient miss did.
   * A command that belongs to no project runs through
   * {@link executeOutsideProject} instead.
   */
  readonly cwd: string | undefined;
  /** Where each output stream goes; absent, both are retained. */
  readonly output?: CommandOutput;
  /** Skip wrapper logging (pre-platform CLI callers whose sink is the console). */
  readonly quiet?: boolean;
  /**
   * Terminate the whole process tree on interruption or timeout instead of only the
   * tracked process. Array form only: the shell form already signals its whole
   * group. Opt in for tools that hand the work to a delegate (ImageMagick and
   * GraphicsMagick rasterize PDF pages through Ghostscript) so the delegate is
   * signalled as part of the same teardown: a new process group on POSIX; on
   * Windows the spawner's `taskkill /T` already reaches the tree.
   */
  readonly killProcessTree?: boolean;
}

/** One output stream passed its ceiling of decoded characters. */
class OutputLimitExceeded extends Schema.TaggedError<OutputLimitExceeded>()(
  'OutputLimitExceeded',
  {
    stream: Schema.Literals(['stdout', 'stderr']),
    limit: Schema.Number,
  },
) {}

/** How one run of a child process ended ({@link runProcess}). */
type ProcessEnd =
  | { readonly _tag: 'Exited'; readonly code: ExitCode }
  /** The exit-code read failed: the child died by a signal it was not sent. */
  | { readonly _tag: 'Signalled'; readonly error: PlatformError }
  /** A stdout or stderr read failed. */
  | { readonly _tag: 'ReadFailed'; readonly error: PlatformError }
  /** It exited (`code`, null for a signal), but its pipes were still open
   *  once the drain grace had passed: a process it started holds them. */
  | { readonly _tag: 'OutputHeld'; readonly code: ExitCode | null }
  | { readonly _tag: 'TimedOut' }
  | Extract<ExecEnd, { readonly _tag: 'LimitExceeded' }>
  | { readonly _tag: 'SpawnFailed'; readonly error: PlatformError };

/** What one run of a child process read, and how it ended. */
interface ProcessRun {
  readonly end: ProcessEnd;
  /** What was read of stdout, untrimmed: complete only when it ended
   *  `Exited` (an `OutputHeld` child exited with its output still open),
   *  and empty when its caller consumed the stream. */
  readonly stdout: string;
  /** Read as `stdout` is. */
  readonly stderr: string;
}

/**
 * A consumer for each output stream, run with each decoded chunk as it
 * arrives. The command retains a stream only when the caller has no consumer
 * for it: the result's `stdout` or `stderr` is then empty.
 */
export interface CommandOutput {
  readonly stdout?: (chunk: string) => Effect.Effect<void>;
  readonly stderr?: (chunk: string) => Effect.Effect<void>;
  /** Decoded character ceiling on each stream, even when consumed; absent,
   *  the shared ceiling of 100,000,000. */
  readonly maxChars?: number;
}

/** How {@link runProcess} feeds, reads and bounds one run. */
interface RunProcessOptions extends CommandOutput {
  /** Written to the child's stdin, which then closes. Without it stdin is
   *  closed at once: a child that reads stdin (a git hook, a lake build
   *  script) must not block on a pipe no one will close. */
  readonly input?: string;
  /** No deadline when absent. */
  readonly timeout?: Duration.Input;
  /** How long the pipes may take to close once the child has exited; absent,
   *  the run waits for them. */
  readonly drainGrace?: Duration.Input;
}

/**
 * The shell a string command runs in: Node's `shell: true` (`buildCommand`),
 * which is `/bin/sh` on POSIX and, on Windows, this process's own `ComSpec`
 * (an empty one counts as unset), else `cmd.exe`. Read the way Node reads
 * it, from `process.env` rather than the `ConfigProvider`: a project's `.env`
 * reaches the child's environment but not Node's choice of shell. Not the
 * person's own shell (`userShell`): a model writes this one's syntax.
 */
export const commandShell: Effect.Effect<string> = Effect.sync(() =>
  IS_WINDOWS ? process.env.ComSpec || 'cmd.exe' : '/bin/sh',
);

/** A line for the shell, or a program and its arguments. */
export type Command = string | readonly [program: string, ...args: string[]];

/** Output kept so far; partial text survives a deadline. */
interface Captured {
  stdout: string;
  stderr: string;
}

function buildCommand(
  command: Command,
  options: ExecuteCommandBaseOptions,
  env: Record<string, string | undefined>,
): ChildProcess.StandardCommand {
  const common = {
    cwd: options.cwd,
    env,
    // `env` is already complete; extending would merge `process.env` back in,
    // restoring the withheld credential variables and the Windows
    // `Path`/`PATH` duplicate `commandEnv` removed.
    extendEnv: false,
  };
  if (typeof command !== 'string') {
    const [argv0, ...args] = command;
    // A process group only when asked: without one, a descendant that
    // inherited stdio is left alone by an interruption or timeout.
    const detached = options.killProcessTree === true && !IS_WINDOWS;
    return argvCommand(argv0, args, { ...common, detached });
  }
  // cmd.exe has neither the sentinel's syntax nor POSIX process groups; the
  // spawner's `taskkill /T` reaches the tree on a stop.
  if (IS_WINDOWS) return ChildProcess.make(command, { ...common, shell: true });
  // A POSIX shell runs as its own process group, so a stop reaches piped
  // children and backgrounded jobs, and carries a lifeline: fd 3 is a pipe
  // only this process holds the write end of. The sentinel (`withLifeline`)
  // blocks reading it; when this process dies by any means, a SIGKILL or a
  // crash included, the kernel closes the write end and the sentinel kills
  // the whole group. The shell closes its own copy before the command runs,
  // so nothing the command starts inherits it. A stop is still the scope's
  // release (SIGTERM to the group, SIGKILL after five seconds), which ends
  // the sentinel with the rest of the group.
  return ChildProcess.make(withLifeline(command), {
    ...common,
    shell: true,
    detached: true,
    additionalFds: { fd3: { type: 'input' } },
  });
}

/**
 * Decode `source` once, stopping with `OutputLimitExceeded`
 * past `maxChars`. The decoder flushes a trailing partial character once, at
 * end of stream.
 */
function drain(
  source: Stream.Stream<Uint8Array, PlatformError>,
  name: 'stdout' | 'stderr',
  captured: Captured,
  options: RunProcessOptions,
): Effect.Effect<void, OutputLimitExceeded | PlatformError> {
  const consume =
    options[name] ??
    ((text: string) =>
      Effect.sync(() => {
        captured[name] += text;
      }));
  const limit = options.maxChars ?? MAX_OUTPUT_CHARS;
  let room = limit;
  return source.pipe(
    Stream.decodeText(),
    Stream.runForEach(
      Effect.fnUntraced(function* (text) {
        if (text === '') return;
        yield* consume(text.slice(0, Math.max(room, 0)));
        room -= text.length;
        if (room < 0)
          return yield* new OutputLimitExceeded({ stream: name, limit });
      }),
    ),
  );
}

/** The command for a log or a message: argv quoted as this platform's
 *  programs split a command line, with control characters escaped. */
function displayCommand(command: Command): string {
  return typeof command === 'string'
    ? command
    : CommandLine.display(command, {
        format: IS_WINDOWS ? 'windows' : 'posix',
      });
}

function resultFromOutcome(
  { end: outcome, stdout, stderr }: ProcessRun,
  command: Command,
  options: ExecuteCommandBaseOptions,
): ExecResult {
  switch (outcome._tag) {
    case 'Exited':
      return execResult(stdout, stderr, outcome);
    case 'Signalled':
      return execResult(
        stdout,
        stderr || `Command was killed: ${toErrorMessage(outcome.error)}`,
        { _tag: 'NoExit' },
      );
    case 'ReadFailed':
      return execResult(
        stdout,
        stderr ||
          `Could not read the command's output: ${toErrorMessage(outcome.error)}`,
        { _tag: 'NoExit' },
      );
    case 'OutputHeld':
      return execResult(
        stdout,
        stderr ||
          `Command exited, but a process it started kept its output open: ${displayCommand(command)}`,
        { _tag: 'NoExit' },
      );
    case 'TimedOut':
      return execResult(
        stdout,
        stderr ||
          `Command timed out after ${options.timeout} milliseconds: ${displayCommand(command)}`,
        outcome,
      );
    case 'LimitExceeded':
      return execResult(
        stdout,
        stderr ||
          `Command's ${outcome.stream} was larger than ${outcome.limit} characters: ${displayCommand(command)}`,
        outcome,
      );
    case 'SpawnFailed': {
      // Never `error.message`: it embeds the argv, which can carry a token.
      const { reason } = outcome.error;
      const detail = reason.description ? `: ${reason.description}` : '';
      return execResult(
        '',
        `Command could not start: ${reason._tag}${detail}`,
        { _tag: 'NotStarted' },
      );
    }
  }
}

/**
 * Wait for the child to exit, unless a read fails first (the output ceiling
 * included), then for its pipes to close; all of it under the deadline.
 */
const awaitEnd = Effect.fnUntraced(function* (
  handle: ChildProcessHandle,
  captured: Captured,
  options: RunProcessOptions,
) {
  // Both streams are always drained, so a full pipe never blocks the child.
  // A shell exits only after its lifeline is released, and that waits for
  // both streams to close: until then a background job may still write.
  const readers = yield* Effect.forkScoped(
    Effect.all(
      [
        drain(handle.stdout, 'stdout', captured, options),
        drain(handle.stderr, 'stderr', captured, options),
      ],
      { concurrency: 'unbounded', discard: true },
    ).pipe(Effect.andThen(releaseLifeline(handle))),
  );
  const read = Fiber.join(readers);
  const finished = Effect.gen(function* () {
    // The exit-code read fails only when the child died by a signal.
    const exit = yield* Effect.raceFirst(
      Effect.result(handle.exitCode),
      read.pipe(Effect.andThen(Effect.never)),
    );
    const drained =
      options.drainGrace === undefined
        ? yield* Effect.asSome(read)
        : yield* read.pipe(Effect.timeoutOption(options.drainGrace));
    const code = Result.isSuccess(exit) ? exit.success : null;
    if (Option.isNone(drained)) return { _tag: 'OutputHeld', code } as const;
    return Result.isSuccess(exit)
      ? ({ _tag: 'Exited', code: exit.success } as const)
      : ({ _tag: 'Signalled', error: exit.failure } as const);
  }).pipe(
    Effect.catchTags({
      OutputLimitExceeded: (error) =>
        Effect.succeed<ProcessEnd>({
          _tag: 'LimitExceeded',
          stream: error.stream,
          limit: error.limit,
        }),
      // A stream read failed while the child may still run: the scope's
      // release, not an unref, ends it.
      PlatformError: (error) =>
        Effect.succeed<ProcessEnd>({ _tag: 'ReadFailed', error }),
    }),
  );
  return yield* options.timeout === undefined
    ? finished
    : finished.pipe(
        Effect.timeoutOrElse({
          duration: options.timeout,
          orElse: () => Effect.succeed<ProcessEnd>({ _tag: 'TimedOut' }),
        }),
      );
});

/**
 * Run `command`, built by the caller (its program or shell, environment and
 * cwd), as a child of this call: write `input` to its stdin, read both
 * streams to their ceiling of decoded characters each ({@link CommandOutput}),
 * and answer how it ended. Never fails.
 *
 * The child lives exactly as long as this call's scope. A deadline, an
 * output-limit trip or an interrupted fiber closes that scope, and that is
 * the whole teardown: SIGTERM to the process (its group when it has one),
 * SIGKILL after {@link FORCE_KILL_AFTER}, and a join on its exit. A child
 * that ends by itself gets the same release. Its stdin and the SIGKILL grace
 * are this runner's, whatever the command says.
 */
export const runProcess = Effect.fn('runProcess')(function* (
  command: ChildProcess.StandardCommand,
  options: RunProcessOptions = {},
) {
  const captured: Captured = { stdout: '', stderr: '' };
  const end: ProcessEnd = yield* ChildProcess.make(
    command.command,
    command.args,
    {
      ...command.options,
      stdin:
        options.input === undefined
          ? 'ignore'
          : Stream.make(new TextEncoder().encode(options.input)),
      forceKillAfter: FORCE_KILL_AFTER,
    },
  ).pipe(
    Effect.matchEffect({
      onFailure: (error: PlatformError) =>
        Effect.succeed<ProcessEnd>({ _tag: 'SpawnFailed', error }),
      onSuccess: (handle) => awaitEnd(handle, captured, options),
    }),
  );
  return { end, ...captured } satisfies ProcessRun;
}, Effect.scoped);

/** {@link executeCommand}'s body, with the project its child sees: a command
 *  outside any project has its own cwd and a null project. */
const runCommand = Effect.fn('executeCommand')(function* (
  command: Command,
  options: ExecuteCommandBaseOptions,
  project: string | null,
): Effect.fn.Return<ExecResult, never, ChildProcessSpawner> {
  if (!options.cwd) {
    if (!options.quiet)
      yield* Effect.logError(
        'Error executing command: No workspace path found',
      );
    return execResult('', 'No workspace path found', { _tag: 'NotStarted' });
  }
  const env = yield* commandEnv(
    yield* options.projectEnv ? inheritedProjectEnv() : inheritedEnv,
    project,
    options.env,
  );
  if (!options.quiet) {
    yield* Effect.logDebug(`Running command: ${displayCommand(command)}`);
  }

  const timeout = options.timeout ?? 0;
  const run = yield* runProcess(buildCommand(command, options, env), {
    ...(timeout > 0 && { timeout: timeout }),
    ...options.output,
  });
  const result = resultFromOutcome(run, command, options);
  if (run.end._tag === 'SpawnFailed') {
    if (!options.quiet)
      yield* Effect.logError(`Error executing command: ${result.stderr}`);
  } else if (!options.quiet && result.stderr) {
    yield* Effect.logDebug(`Command stderr: ${result.stderr}`);
  }
  return result;
});

/**
 * Execute an external command in `cwd`, over the process's
 * `ChildProcessSpawner`. Its lines take the caller's log channel.
 *
 * Never fails: how the command ended (an exit code, a timeout, a max-buffer
 * trip, no start at all, or no exit of its own: a signal or an unreadable
 * stream) is the {@link ExecResult}'s `end`.
 *
 * The process lives exactly as long as this call's scope. A deadline, an
 * output-limit trip or an interrupted fiber closes that scope, and
 * that is the whole teardown: SIGTERM to the process (its group when it has
 * one), SIGKILL after five seconds, and a join on its exit. A command that
 * ends by itself gets the same release, so jobs its shell backgrounded end
 * with it. The array form runs in our process group unless
 * `killProcessTree` asks for its own; on POSIX the string form runs its shell
 * in its own group, on a lifeline that ends the group if this process dies
 * without running the release.
 */
export const executeCommand = (
  command: Command,
  options: ExecuteCommandBaseOptions,
): Effect.Effect<ExecResult, never, ChildProcessSpawner> =>
  runCommand(command, options, options.cwd ?? null);

/**
 * {@link executeCommand} for a command that belongs to no project: a version
 * or lookup probe, or a tool given only absolute paths. It runs in the
 * system's temporary directory, never the process's own working directory
 * (`/` for an app started from the Dock) or a project's, and its child sees
 * no `PROJECT_DIR` or `PROJECT_NAME`.
 */
export const executeOutsideProject = Effect.fn('executeOutsideProject')(
  function* (
    command: Command,
    options: Omit<ExecuteCommandBaseOptions, 'cwd' | 'projectEnv'>,
  ): Effect.fn.Return<ExecResult, never, ChildProcessSpawner> {
    return yield* runCommand(command, { ...options, cwd: os.tmpdir() }, null);
  },
);

/**
 * A long-lived child's stderr, decoded and passed on as it is read, with its
 * last `limit` characters kept for the report of its exit: `tail` reads
 * them, and `ended` waits for the stream to end, however it ends. Whoever
 * reads `stream` drains it; the exit's report waits on `ended` for as long
 * as it allows a descendant holding the pipe.
 */
export const keepStderrTail = <E>(
  stderr: Stream.Stream<Uint8Array, E>,
  limit: number,
) =>
  Effect.gen(function* () {
    const tail = yield* Ref.make('');
    const ended = yield* Deferred.make<void>();
    return {
      stream: stderr.pipe(
        Stream.decodeText(),
        Stream.tap((text) =>
          Ref.update(tail, (current) => appendTail(current, text, limit)),
        ),
        Stream.ensuring(Deferred.succeed(ended, undefined)),
      ),
      tail: Ref.get(tail),
      ended: Deferred.await(ended),
    };
  });

/**
 * Run the version command `command` outside any project, quietly and for at
 * most five seconds: whether it answered (it exited 0, or printed a version,
 * since some tools exit non-zero for their version command), and how it
 * ended. The one reading of "this tool is installed" a probe makes.
 */
export const probeVersion = Effect.fn('probeVersion')(function* (
  command: Command,
): Effect.fn.Return<
  { readonly answered: boolean; readonly result: ExecResult },
  never,
  ChildProcessSpawner
> {
  const result = yield* executeOutsideProject(command, {
    timeout: 5000,
    quiet: true,
  });
  const printsVersion = (text: string) => /\d+\.\d+/.test(text);
  return {
    answered:
      result.success ||
      printsVersion(result.stdout) ||
      printsVersion(result.stderr),
    result,
  };
});
