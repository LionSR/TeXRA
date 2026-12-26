// Standard library imports
import { existsSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Third-party imports
import which from 'which';
import { Context, Effect, Predicate, Result, Schema } from 'effect';

import { envVar } from '@texra-ai/llm';

// Local imports
import { withLogChannel } from '@logger/effectLog';
import { ensureError } from '@utils/errors/errorMessage';

/**
 * An existence probe that asserts an absolute path and then asks `node:fs`.
 * A relative one is refused with a thrown `Path must be absolute`: some of
 * the roots searched come straight from the environment, so a probe that
 * quietly answered "absent" would drop those directories from PATH with
 * nothing to show for it.
 */
export function existsAtAbsolute(target: string): boolean {
  if (!path.isAbsolute(target)) {
    throw new Error(`Path must be absolute: ${target}`);
  }
  return existsSync(target);
}

/** Whether the current platform is Windows (cached at module load). */
export const IS_WINDOWS = process.platform === 'win32';

/** An environment variable's name as the platform compares it: Windows
 *  matches names case-insensitively (`Path` is `PATH`), POSIX exactly. */
export const envNameKey = (name: string): string =>
  IS_WINDOWS ? name.toUpperCase() : name;

/** Whether `name` names the PATH variable, in any casing on every platform,
 *  so {@link withExtendedPath} collapses every spelling into one key. */
export const isPathName = (name: string): boolean =>
  name.toLowerCase() === 'path';

/** The PATH `env` names, in any casing: the last spelling when it holds
 *  several, the override a caller merged over the platform's. */
export const pathValue = (
  env: Readonly<Record<string, string | undefined>>,
): string | undefined =>
  Object.entries(env).findLast(([name]) => isPathName(name))?.[1];

/**
 * The directories an app adds to the PATH a command runs and resolves on:
 * the package-manager and tool installs a GUI-launched process may lack.
 * Absent, none.
 */
export const CommandDirs = Context.Reference<() => readonly string[]>(
  '@texra-ai/worldline/CommandDirs',
  { defaultValue: () => () => [] },
);

/** The operating system named no home directory for this user. */
export class HomeDirectoryUnresolved extends Schema.TaggedError<HomeDirectoryUnresolved>()(
  'HomeDirectoryUnresolved',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * The user's home directory, read now, or why none resolves.
 * `os.homedir()` throws a SystemError (UV_ENOENT) where it cannot be
 * determined (a uid with no passwd entry and no `HOME`: containers, CI, some
 * remote setups), and can return an empty string. The one read of it: a
 * synchronous caller (a redaction, a display) reads this, an Effect caller
 * {@link homeDirectory}.
 */
export function readHomeDirectory(): Result.Result<
  string,
  HomeDirectoryUnresolved
> {
  try {
    const home = os.homedir();
    return home === ''
      ? Result.fail(
          new HomeDirectoryUnresolved({
            message: 'os.homedir() returned an empty string',
          }),
        )
      : Result.succeed(home);
  } catch (cause) {
    return Result.fail(
      new HomeDirectoryUnresolved({
        message: ensureError(cause).message,
        cause,
      }),
    );
  }
}

/**
 * The user's home directory, or `undefined` where none resolves
 * ({@link readHomeDirectory}). Every file the caller would read under the
 * home directory is then skipped, so the failure is logged at warn rather
 * than read as "no such file".
 */
export const homeDirectory: Effect.Effect<string | undefined> = Effect.suspend(
  () => Effect.fromResult(readHomeDirectory()),
).pipe(
  Effect.catch((error) =>
    Effect.logWarning(
      `The home directory could not be resolved; files under it (user settings, skills, ignore rules, logins) are skipped: ${error.message}`,
    ).pipe(Effect.as(undefined)),
  ),
  withLogChannel('platformPaths'),
);

/**
 * `input` with a leading `~` read as `home`, as a shell reads it: `~` alone
 * or followed by a separator (`/` everywhere, a backslash on Windows too);
 * any other spelling (`~vendor`) unchanged. `undefined` only when `input`
 * names the home directory and none resolves.
 */
export function expandHome(
  input: string,
  home: string | undefined,
): string | undefined {
  if (
    input !== '~' &&
    !input.startsWith('~/') &&
    !input.startsWith(`~${path.sep}`)
  )
    return input;
  return home === undefined ? undefined : path.join(home, input.slice(1));
}

/**
 * Another agent tool's home folder: where its variable names it
 * (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, …), a leading `~` read as `home` as
 * the agents read it, else `folder` under `home`.
 */
export const agentHome = (
  variable: string,
  folder: string,
  home: string,
): Effect.Effect<string> =>
  Effect.map(envVar(variable), (set) => {
    const named = set?.trim();
    return named
      ? path.resolve(expandHome(named, home) ?? named)
      : path.join(home, folder);
  });

/**
 * Extend PATH with the `appDirs` (`CommandDirs`) that are missing, checked
 * on every call: a directory the user creates mid-session (installing git on
 * the advice of our own "Git is not installed" message) is on the next
 * command's PATH. The check is a few `stat`s, microseconds beside the spawn
 * it precedes.
 */
function extendEnvPath(
  basePath: string | undefined,
  appDirs: readonly string[],
): string {
  const segments = (basePath ?? (process.env.PATH || ''))
    .split(path.delimiter)
    .filter(Boolean);
  for (const dir of appDirs) {
    if (!segments.includes(dir) && existsAtAbsolute(dir)) segments.push(dir);
  }
  return segments.join(path.delimiter);
}

/**
 * Return a copy of `env` whose PATH is {@link extendEnvPath}'s, written under
 * the key the environment already uses. Windows spells it `Path`, and a
 * plain object copied out of `process.env` is case-sensitive, so writing
 * `PATH` beside it would hand a child two spellings of one variable.
 */
export function withExtendedPath<T extends NodeJS.ProcessEnv>(
  env: T,
  appDirs: readonly string[],
): T {
  // A caller that merges its own `PATH` onto a Windows `Path` arrives with
  // two: both collapse into the first (the platform's) spelling, valued by
  // `pathValue`, so no shadowed spelling is left beside it.
  const keys = Object.keys(env).filter(isPathName);
  const key = keys[0] ?? 'PATH';
  const extended = {
    ...env,
    [key]: extendEnvPath(pathValue(env), appDirs),
  };
  for (const shadowed of keys.slice(1)) delete extended[shadowed];
  return extended;
}

/** `env` on the PATH extended with the app's {@link CommandDirs}. */
export const withCommandDirs = <T extends NodeJS.ProcessEnv>(
  env: T,
): Effect.Effect<T> =>
  Effect.map(CommandDirs, (appDirs) => withExtendedPath(env, appDirs()));

/** Whether a process with the id `pid` is running on this machine. */
export function processRunning(pid: number): boolean {
  try {
    // Signal 0 sends nothing: it only checks that the process can be signalled.
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Another user's process is refused, and is running.
    return Predicate.hasProperty(error, 'code') && error.code === 'EPERM';
  }
}

/** Whether a command word names a file by path (it holds a separator)
 *  rather than a program to look up on PATH. */
export const namesPath = (word: string): boolean =>
  word.includes('/') || word.includes(path.sep);

/** The PATH a command lookup searches: the process's, extended with
 *  `appDirs` (`CommandDirs`). A child runs on `inheritedEnv`'s PATH, where
 *  a project's `.env` PATH comes first. */
export const commandPath = (appDirs: readonly string[]): string =>
  extendEnvPath(undefined, appDirs);

/**
 * Resolve `name` the way a shell would, or null on a miss: on
 * {@link commandPath}, or on `options.path` extended the same way. In-process (npm `which`), and PATHEXT-aware on Windows, so a bare
 * `npm` resolves to its `npm.cmd` shim without spawning `where`/`which`.
 */
export function whichOnExtendedPath(
  name: string,
  appDirs: readonly string[],
  options: {
    /**
     * Only a file that runs without a shell, as an SDK or a direct spawn
     * needs: on Windows an `.EXE`, never the shims `npm install -g` writes
     * beside it (`claude`, a POSIX sh script for Git Bash, and `claude.cmd`
     * and `claude.ps1`, which need a shell). A lookup that finds only shims
     * then misses, so the caller can say what to install.
     */
    readonly executable?: boolean;
    /** The PATH the command's own environment names, searched in place of
     *  the process's: the child runs on it, so the lookup reads it too. */
    readonly path?: string;
  } = {},
): string | null {
  return which.sync(name, {
    nothrow: true,
    path: extendEnvPath(options.path, appDirs),
    // `PATHEXT` when absent.
    pathExt: options.executable === true ? '.EXE' : undefined,
  });
}
