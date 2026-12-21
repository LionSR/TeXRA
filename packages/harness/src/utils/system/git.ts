/**
 * How TeXRA runs git: the reads every host, tool and the harness itself ask
 * of a repository, under one timeout, and the one runner for a command that
 * changes something.
 *
 * A read never fails: a failed or timed-out `git` answers `false` or `null`,
 * and the caller says what that means for its own task. Interrupting the
 * calling fiber kills the `git` process (its scope owns that teardown).
 * Nothing here reads ambient state: `cwd` is the folder to read, carried as
 * data by whoever holds it.
 *
 * Every command, a read included, runs under the machine git environment and
 * never the project's `.env`: a run reads its workspace's repository before
 * anyone has approved anything, and a `PATH` or `GIT_CONFIG_*` a cloned
 * project carries must not choose the program that read runs.
 */

// Third-party imports
import { Effect, Option, Record as EffectRecord } from 'effect';
import * as PlatformError from 'effect/PlatformError';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import { withLogChannel } from '@logger/effectLog';
import { runProcess } from './execUtils';
import { withCommandDirs } from './platformPaths';
import { argvCommand } from './windowsCommandLine';

const GIT_READ_TIMEOUT_MS = 10_000;

/**
 * One `git` read of the repository at `cwd`: how it ended, or null when git
 * could not run or did not answer in time. A read changes nothing and runs
 * nothing the repository names: `--no-optional-locks` keeps `status` from
 * rewriting the index (and so from its `post-index-change` hook), and the
 * repository's `core.fsmonitor` command is not started.
 */
const gitRead = (
  cwd: string,
  args: readonly string[],
): Effect.Effect<MachineGitResult | null, never, ChildProcessSpawner> =>
  machineGit(
    [
      '--no-optional-locks',
      '-c',
      'core.fsmonitor=false',
      '--no-pager',
      ...args,
    ],
    { cwd },
  ).pipe(
    Effect.timeoutOption(GIT_READ_TIMEOUT_MS),
    Effect.map(Option.getOrNull),
    // Git is not installed, or the folder is gone: no answer, as documented.
    Effect.orElseSucceed(() => null),
  );

/** The trimmed stdout of a successful `git` read, `''` included, or null. */
function gitOutput(
  cwd: string,
  ...args: readonly string[]
): Effect.Effect<string | null, never, ChildProcessSpawner> {
  return Effect.map(gitRead(cwd, args), (result) =>
    result?.code === 0 ? result.stdout.trim() : null,
  );
}

/** The trimmed stdout of a successful, non-empty `git` read, or null. */
const gitValue = (cwd: string, ...args: readonly string[]) =>
  Effect.map(gitOutput(cwd, ...args), (value) => (value === '' ? null : value));

/** The repository name, which can differ from the checkout folder. Only
 * return the last path component. The remote URL may contain credentials. */
export const gitRepositoryName = (cwd: string) =>
  Effect.map(
    gitValue(cwd, 'remote', 'get-url', 'origin'),
    (url) =>
      url
        ?.split(/[?#]/u, 1)[0]
        .match(/\/([\p{L}\p{N}_.-]+?)(?:\.git)?\/?$/u)?.[1] ?? null,
  );

/**
 * Whether `cwd` is inside a git work tree. A bare repository and the inside
 * of `.git` are not: nothing there can be checked out or written to.
 * `undefined` means "no folder", which is not a repository.
 */
export function isGitRepository(
  cwd: string | undefined,
): Effect.Effect<boolean, never, ChildProcessSpawner> {
  if (!cwd) return Effect.succeed(false);
  return Effect.map(
    gitValue(cwd, 'rev-parse', '--is-inside-work-tree'),
    (value) => value === 'true',
  );
}

/**
 * The absolute git directory and top level of the checkout holding `cwd`, or
 * null when `cwd` is in no work tree or git could not say. A failure other
 * than "not a repository" is logged at warn.
 */
export const gitDirAndTopLevel = Effect.fn('git.gitDirAndTopLevel')(function* (
  cwd: string,
): Effect.fn.Return<
  { readonly gitDir: string; readonly topLevel: string } | null,
  never,
  ChildProcessSpawner
> {
  const result = yield* gitRead(cwd, [
    'rev-parse',
    '--path-format=absolute',
    '--git-dir',
    '--show-toplevel',
  ]);
  const [gitDir = '', topLevel = ''] = (result?.stdout ?? '')
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim());
  if (result?.code === 0 && gitDir !== '' && topLevel !== '')
    return { gitDir, topLevel };
  const stderr = result?.stderr ?? '';
  if (!/not a git repository|must be run in a work tree/i.test(stderr))
    yield* Effect.logWarning(
      `Cannot resolve the git repository of ${cwd}: ${stderr || 'git gave no answer'}`,
    ).pipe(withLogChannel('platform'));
  return null;
});

/** The checked-out branch, or null when HEAD is detached or unreadable. */
export function currentBranch(
  cwd: string,
): Effect.Effect<string | null, never, ChildProcessSpawner> {
  return Effect.map(
    gitValue(cwd, 'rev-parse', '--abbrev-ref', 'HEAD'),
    (branch) => (branch === 'HEAD' ? null : branch),
  );
}

/** Whether the work tree has changes `git status` reports, or null when git
 *  could not say. */
export function workTreeDirty(
  cwd: string,
): Effect.Effect<boolean | null, never, ChildProcessSpawner> {
  return Effect.map(gitOutput(cwd, 'status', '--porcelain'), (value) =>
    value === null ? null : value !== '',
  );
}

/**
 * Environment keys that let git invoke arbitrary helper programs (editors,
 * pagers, askpass, external-diff, config overrides). Stripped before handing
 * the environment to a non-interactive git subprocess so an inherited value
 * can't run a helper or redirect config during automated operations.
 */
const GIT_UNSAFE_ENV_KEYS = new Set([
  'editor',
  'git_askpass',
  'git_config_global',
  'git_config_system',
  'git_config_count',
  'git_config',
  'git_editor',
  'git_exec_path',
  'git_external_diff',
  'git_pager',
  'git_proxy_command',
  'git_sequence_editor',
  'git_template_dir',
  'pager',
  'prefix',
  'ssh_askpass',
]);

/**
 * The environment of a non-interactive git subprocess: the current
 * environment without the helper-invoking keys, `GIT_TERMINAL_PROMPT=0` so git
 * never blocks on a tty prompt, the caller's `env` over them, and `PATH`
 * extended via {@link withCommandDirs} so a GUI-launched host (whose minimal
 * PATH may omit Homebrew, `/usr/local/bin`, or Windows' `Git\cmd`) still
 * resolves `git`, after the merge so the child gets one PATH spelling. It
 * strips only because it replaces the child's environment (`extendEnv: false`).
 */
const machineGitEnv = (
  extra: Readonly<Record<string, string>> | undefined,
): Effect.Effect<NodeJS.ProcessEnv> =>
  Effect.suspend(() =>
    withCommandDirs({
      ...EffectRecord.filter(
        process.env,
        (_, key) => !GIT_UNSAFE_ENV_KEYS.has(key.toLowerCase()),
      ),
      GIT_TERMINAL_PROMPT: '0',
      ...extra,
    }),
  );

/** How a {@link machineGit} command ended. */
interface MachineGitResult {
  readonly stdout: string;
  /** Trimmed. */
  readonly stderr: string;
  readonly code: number;
}

/**
 * Run one `git` command that may change something (a clone, a fetch, a
 * checkout) under the machine git environment, with `env` added over it and
 * `input` on stdin. It reads both streams to the exit and fails only when
 * the process could not run or its output could not be read; a non-zero
 * exit is the caller's to word.
 */
export const machineGit = Effect.fn('git.machineGit')(function* (
  args: readonly string[],
  options: {
    readonly cwd?: string;
    readonly env?: Readonly<Record<string, string>>;
    readonly input?: string;
  } = {},
) {
  const { end, stdout, stderr } = yield* runProcess(
    argvCommand('git', args, {
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      env: yield* machineGitEnv(options.env),
      // A merge with `process.env` would bring back the stripped keys.
      extendEnv: false,
    }),
    options.input === undefined ? {} : { input: options.input },
  );
  switch (end._tag) {
    case 'Exited':
      return {
        stdout,
        stderr: stderr.trim(),
        code: end.code,
      } satisfies MachineGitResult;
    case 'SpawnFailed':
    case 'Signalled':
    case 'ReadFailed':
      return yield* end.error;
    case 'OutputHeld':
    case 'LimitExceeded':
    case 'TimedOut':
      return yield* PlatformError.systemError({
        _tag: 'InvalidData',
        module: 'ChildProcess',
        method: 'git',
        description:
          end._tag === 'LimitExceeded'
            ? `its ${end.stream} was larger than ${end.limit} characters`
            : 'its output was not read to its end',
      });
  }
});
