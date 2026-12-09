import * as os from 'node:os';
import * as path from 'node:path';

import { Duration, Effect, Fiber, Schema, Stream } from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as CommandLine from 'effect/process/CommandLine';

import { withLogChannel } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { inheritedEnv } from '@utils/system/envFlags';
import { IS_WINDOWS, withCommandDirs } from '@utils/system/platformPaths';
import { toWindowsCommand } from '@utils/system/windowsCommandLine';
import type {
  ChildProcessHandle,
  ChildProcessSpawner,
} from 'effect/process/ChildProcessSpawner';
import type { PlatformError } from 'effect/PlatformError';

/** How a command ended. */
export type ExecEnd =
  | { readonly _tag: 'Exited'; readonly code: number }
  | { readonly _tag: 'TimedOut' }
  | { readonly _tag: 'LimitExceeded'; readonly stream: 'stdout' | 'stderr' }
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

/** SIGTERM to SIGKILL escalation for every teardown the scope runs. */
const FORCE_KILL_AFTER = Duration.seconds(5);
/** Decoded characters a command's output stream may retain before the
 *  command is stopped: one ceiling for every command, since no caller wants
 *  another. */
export const MAX_OUTPUT_CHARS = 100_000_000;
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
 * init). The command starts on line 2, so the shell's error messages number
 * its lines as before.
 */
const withLifeline = (command: string): string =>
  '(read x <&3 || kill -s KILL 0) >/dev/null 2>&1 & _lifeline_pid=$!; exec 3<&-; (\n' +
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
 * The complete environment a command runs with: {@link inheritedEnv} on the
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
  /** Variables set over the process's own environment for this command. */
  readonly env?: Record<string, string>;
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
  /**
   * Called with each decoded chunk of either stream as it arrives. A caller
   * that streams the output keeps what it needs itself: the result's
   * `stdout` and `stderr` then retain nothing, and the output ceiling stops
   * nothing.
   */
  readonly onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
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

/** One output stream passed {@link MAX_OUTPUT_CHARS} decoded characters. */
class OutputLimitExceeded extends Schema.TaggedError<OutputLimitExceeded>()(
  'OutputLimitExceeded',
  {
    stream: Schema.Literals(['stdout', 'stderr']),
  },
) {}

/** How a spawned command ended, before it is read as an `ExecResult`. */
type Outcome =
  | { readonly _tag: 'Exited'; readonly code: number }
  // The exit-code read failed: the child died by a signal it was not sent.
  | { readonly _tag: 'Signalled'; readonly description: string }
  // A stdout or stderr read failed before the child ended.
  | { readonly _tag: 'ReadFailed'; readonly description: string }
  | { readonly _tag: 'TimedOut' }
  | { readonly _tag: 'LimitExceeded'; readonly stream: 'stdout' | 'stderr' }
  | { readonly _tag: 'SpawnFailed'; readonly error: PlatformError };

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

/** Output kept so far; partial text survives a deadline. */
interface Captured {
  stdout: string;
  stderr: string;
}

function buildCommand(
  command: string | string[],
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
    // Nothing writes to a command's stdin, so it gets EOF at once: a child
    // that reads stdin (a git hook, a lake build script) must not block on a
    // pipe no one will close.
    stdin: 'ignore' as const,
    forceKillAfter: FORCE_KILL_AFTER,
  };
  if (Array.isArray(command)) {
    const [argv0, ...args] = command;
    // A process group only when asked: without one, a descendant that
    // inherited stdio is left alone by an interruption or timeout.
    const detached = options.killProcessTree === true && !IS_WINDOWS;
    return IS_WINDOWS
      ? toWindowsCommand(argv0, args, { ...common, detached })
      : ChildProcess.make(argv0, args, { ...common, detached });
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
 * Decode `source` into `captured[name]`, stopping with `OutputLimitExceeded`
 * past {@link MAX_OUTPUT_CHARS}. The decoder flushes a trailing partial character
 * once, at end of stream.
 */
function drain(
  source: Stream.Stream<Uint8Array, PlatformError>,
  name: 'stdout' | 'stderr',
  captured: Captured,
  options: ExecuteCommandBaseOptions,
): Effect.Effect<void, OutputLimitExceeded | PlatformError> {
  const { onOutput } = options;
  const emit = (text: string): Effect.Effect<void, OutputLimitExceeded> => {
    if (text === '') return Effect.void;
    if (onOutput !== undefined) {
      onOutput(name, text);
      return Effect.void;
    }
    const room = MAX_OUTPUT_CHARS - captured[name].length;
    captured[name] += text.slice(0, Math.max(room, 0));
    return text.length > room
      ? Effect.fail(new OutputLimitExceeded({ stream: name }))
      : Effect.void;
  };
  return source.pipe(Stream.decodeText(), Stream.runForEach(emit));
}

/** The command for a log or a message: argv quoted as this platform's
 *  programs split a command line, with control characters escaped. */
function displayCommand(command: string | string[]): string {
  return Array.isArray(command)
    ? CommandLine.display(command, { format: IS_WINDOWS ? 'windows' : 'posix' })
    : command;
}

function resultFromOutcome(
  outcome: Outcome,
  { stdout, stderr }: Captured,
  command: string | string[],
  options: ExecuteCommandBaseOptions,
): ExecResult {
  switch (outcome._tag) {
    case 'Exited':
      return execResult(stdout, stderr, outcome);
    case 'Signalled':
      return execResult(
        stdout,
        stderr || `Command was killed: ${outcome.description}`,
        { _tag: 'NoExit' },
      );
    case 'ReadFailed':
      return execResult(
        stdout,
        stderr || `Could not read the command's output: ${outcome.description}`,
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
          `Command's ${outcome.stream} was larger than ${MAX_OUTPUT_CHARS} characters: ${displayCommand(command)}`,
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

/** Wait for the command to end, or its deadline or output limit. */
const awaitOutcome = Effect.fnUntraced(function* (
  handle: ChildProcessHandle,
  captured: Captured,
  options: ExecuteCommandBaseOptions,
) {
  // Both streams are always drained, so a full pipe never blocks the child.
  const outFiber = yield* Effect.forkScoped(
    drain(handle.stdout, 'stdout', captured, options),
  );
  const errFiber = yield* Effect.forkScoped(
    drain(handle.stderr, 'stderr', captured, options),
  );
  // A shell exits only after its lifeline is released, and that waits for
  // both streams to close: until then a background job may still write.
  const finished = Effect.all([Fiber.join(outFiber), Fiber.join(errFiber)], {
    concurrency: 'unbounded',
  }).pipe(
    Effect.andThen(releaseLifeline(handle)),
    Effect.andThen(
      Effect.match(handle.exitCode, {
        onSuccess: (code): Outcome => ({ _tag: 'Exited', code }),
        // The exit-code read fails only when the child died by a signal.
        onFailure: (error): Outcome => ({
          _tag: 'Signalled',
          description: toErrorMessage(error),
        }),
      }),
    ),
    Effect.catchTags({
      OutputLimitExceeded: (error) =>
        Effect.succeed<Outcome>({
          _tag: 'LimitExceeded',
          stream: error.stream,
        }),
      // A stream read failed while the child may still run: the scope's
      // release, not an unref, ends it.
      PlatformError: (error) =>
        Effect.succeed<Outcome>({
          _tag: 'ReadFailed',
          description: toErrorMessage(error),
        }),
    }),
  );
  const timeout = options.timeout ?? 0;
  return yield* timeout > 0
    ? finished.pipe(
        Effect.timeoutOrElse({
          duration: Duration.millis(timeout),
          orElse: () => Effect.succeed<Outcome>({ _tag: 'TimedOut' }),
        }),
      )
    : finished;
});

/** Spawn the command in the caller's scope and read how it ended. */
const runSpawned = Effect.fnUntraced(function* (
  command: string | string[],
  options: ExecuteCommandBaseOptions,
  env: Record<string, string | undefined>,
) {
  const captured: Captured = { stdout: '', stderr: '' };
  const outcome: Outcome = yield* buildCommand(command, options, env).pipe(
    Effect.matchEffect({
      onFailure: (error: PlatformError) =>
        Effect.succeed<Outcome>({ _tag: 'SpawnFailed', error }),
      onSuccess: (handle) => awaitOutcome(handle, captured, options),
    }),
  );
  return {
    outcome,
    result: resultFromOutcome(outcome, captured, command, options),
  };
});

/** Spawn `command` in `options.cwd`, as part of `project` or of none, and
 *  read how it ended. */
const execute = Effect.fnUntraced(function* (
  command: string | string[],
  options: ExecuteCommandBaseOptions,
  project: string | null,
): Effect.fn.Return<ExecResult, never, ChildProcessSpawner> {
  const env = yield* commandEnv(yield* inheritedEnv(), project, options.env);
  if (!options.quiet) {
    yield* Effect.logDebug(`Running command: ${displayCommand(command)}`);
  }

  const { outcome, result } = yield* Effect.scoped(
    runSpawned(command, options, env),
  );
  if (outcome._tag === 'SpawnFailed') {
    if (!options.quiet)
      yield* Effect.logError(`Error executing command: ${result.stderr}`);
  } else if (!options.quiet && result.stderr) {
    yield* Effect.logDebug(`Command stderr: ${result.stderr}`);
  }
  return result;
});

/**
 * Execute an external command in `cwd` with the workspace env, over the
 * process's `ChildProcessSpawner`. Its lines take the caller's log channel.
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
export const executeCommand = Effect.fn('executeCommand')(function* (
  command: string | string[],
  options: ExecuteCommandBaseOptions,
): Effect.fn.Return<ExecResult, never, ChildProcessSpawner> {
  const { cwd } = options;
  if (!cwd) {
    if (!options.quiet)
      yield* Effect.logError(
        'Error executing command: No workspace path found',
      );
    return execResult('', 'No workspace path found', { _tag: 'NotStarted' });
  }
  return yield* execute(command, options, cwd);
});

/**
 * {@link executeCommand} for a command that belongs to no project: a version
 * or lookup probe, or a tool given only absolute paths. It runs in the
 * system's temporary directory, never the process's own working directory
 * (`/` for an app started from the Dock) or a project's, and its child sees
 * no `PROJECT_DIR` or `PROJECT_NAME`.
 */
export const executeOutsideProject = Effect.fn('executeOutsideProject')(
  function* (
    command: string | string[],
    options: Omit<ExecuteCommandBaseOptions, 'cwd'>,
  ): Effect.fn.Return<ExecResult, never, ChildProcessSpawner> {
    return yield* execute(command, { ...options, cwd: os.tmpdir() }, null);
  },
);

/**
 * Run the version command `command` outside any project, quietly and for at
 * most five seconds: whether it answered (it exited 0, or printed a version,
 * since some tools exit non-zero for their version command), and how it
 * ended. The one reading of "this tool is installed" a probe makes.
 */
export const probeVersion = Effect.fn('probeVersion')(function* (
  command: readonly string[],
): Effect.fn.Return<
  { readonly answered: boolean; readonly result: ExecResult },
  never,
  ChildProcessSpawner
> {
  const result = yield* executeOutsideProject([...command], {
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
