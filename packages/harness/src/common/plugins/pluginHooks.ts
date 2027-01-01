// Running an installed plugin's Claude Code command hooks. A hook is third-party code, so it never loads in process: it
// runs as a child process in its own process group, with a scrubbed
// environment, the workspace root as its cwd and a timeout, and the whole
// group is killed when the hook times out, its caller is interrupted, or it
// exits. What it prints is read by `./hookProtocol`.

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - utilities
import { toErrorMessage } from '@utils/errors/errorMessage';
import {
  CommandDirs,
  homeDirectory,
  IS_WINDOWS,
  whichOnExtendedPath,
  withExtendedPath,
} from '@utils/system/platformPaths';
import { runProcess } from '@utils/system/execUtils';
import { argvCommand } from '@utils/system/windowsCommandLine';

// Local imports - this module's neighbours
import type { ConfiguredHook } from './hookConfig';
import type { HookRun } from './hookProtocol';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** What a hook's placeholders and `CLAUDE_*` variables name when it runs. */
interface HookPlaces {
  /** The plugin directory: `CLAUDE_PLUGIN_ROOT`. */
  readonly pluginRoot: string;
  /** The workspace root, the hook's cwd: `CLAUDE_PROJECT_DIR`. */
  readonly projectDir: string;
  /** The plugin's persistent data directory: `CLAUDE_PLUGIN_DATA`. */
  readonly pluginData: string;
}

const PLACEHOLDERS = [
  ['CLAUDE_PLUGIN_ROOT', 'pluginRoot'],
  ['CLAUDE_PROJECT_DIR', 'projectDir'],
  ['CLAUDE_PLUGIN_DATA', 'pluginData'],
] as const;

/** `${NAME}` or `$NAME` for a placeholder; a longer name (`$NAME_OLD`) is
 *  another variable, as a shell reads it. */
const PLACEHOLDER = new RegExp(
  String.raw`\$\{(\w+)\}|\$(${PLACEHOLDERS.map(([name]) => name).join('|')})(?!\w)`,
  'g',
);

/** Substitute `${NAME}` and `$NAME` for each placeholder that has a value. */
const expand = (value: string, places: Partial<HookPlaces>) =>
  // Written through a function: the value is a path, and a `$$` or `$&` in
  // it is not a replacement pattern.
  value.replaceAll(PLACEHOLDER, (written, braced?: string, bare?: string) => {
    const key = PLACEHOLDERS.find(([name]) => name === (braced ?? bare))?.[1];
    return (key && places[key]) ?? written;
  });

/** The plugin data directory the harness keeps for `name`. */
export const pluginDataDir = (globalStorage: string, name: string) =>
  path.join(globalStorage, 'plugin-data', name);

/**
 * The shell a shell-form hook (no `args`) runs under: `/bin/sh` on macOS and
 * Linux; on Windows `bash` (Git Bash) from the PATH extended with `appDirs`
 * (`CommandDirs`), or null when there is none, and then a shell-form hook
 * cannot run.
 */
export const hookShell = (appDirs: readonly string[]): string | null =>
  IS_WINDOWS ? whichOnExtendedPath('bash', appDirs) : '/bin/sh';

export const NO_SHELL =
  'cannot run here: a shell-form hook needs bash (Git Bash) on PATH on Windows';

// ----------------------------------------------------------------------- run

/** How long, once the hook exits, its pipes may take to drain: a background
 *  child still holding them is not waited for, and dies with the group. */
const STDIO_GRACE = '250 millis';

/** Characters of a hook's stream kept before the hook is stopped and its
 *  answer dropped: its protocol reads a few thousand, and hooks are third-party code
 *  run concurrently, so the command ceiling is far too much to hold. */
const HOOK_OUTPUT_MAX_CHARS = 1_000_000;

/**
 * Run one command hook with `input` on stdin, as a child process of the
 * caller's fiber: shell form (`hookShell() -c`) or exec form, in
 * `places.projectDir`, with only `PATH` (extended with `CommandDirs`, the
 * PATH `pinHook` resolved on), `HOME` and the `CLAUDE_*` placeholders in its
 * environment — never the process's API keys. It is spawned in its own
 * process group. Its output is read until it exits (and briefly after), up
 * to `HOOK_OUTPUT_MAX_CHARS` a stream, past which it is stopped and
 * `unread`; the scope then closes, which kills the whole group (SIGTERM, then
 * SIGKILL), as does a timeout or an interrupt, whether or not the pipes
 * closed. Never fails: a process that cannot start is an `unstartable` run.
 */
export const runHook = Effect.fn('pluginHooks.run')(function* (
  hook: ConfiguredHook,
  input: string,
  places: HookPlaces,
): Effect.fn.Return<
  HookRun,
  never,
  ChildProcessSpawner | FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const appDirs = (yield* CommandDirs)();
  // A hook with no `args` is a shell command line; one with them is run as
  // written.
  const shell = hookShell(appDirs);
  const invocation =
    hook.args !== undefined
      ? ([
          expand(hook.command, places),
          hook.args.map((a) => expand(a, places)),
        ] as const)
      : shell === null
        ? null
        : ([shell, ['-c', hook.command]] as const);
  if (invocation === null)
    return { kind: 'unstartable', message: `${hook.command}: ${NO_SHELL}` };
  const [command, args] = invocation;
  // A hook where no home resolves (logged by `homeDirectory`) runs without
  // HOME, as its shell would.
  const home = yield* homeDirectory;
  const env = withExtendedPath(
    {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      ...(home === undefined ? {} : { HOME: home }),
      CLAUDE_PROJECT_DIR: places.projectDir,
      CLAUDE_PLUGIN_ROOT: places.pluginRoot,
      CLAUDE_PLUGIN_DATA: places.pluginData,
    },
    appDirs,
  );
  const unstartable = (error: unknown): HookRun => ({
    kind: 'unstartable',
    message: `${hook.args === undefined ? hook.command : command}: ${toErrorMessage(error)}`,
  });
  return yield* fs.makeDirectory(places.pluginData, { recursive: true }).pipe(
    Effect.andThen(
      Effect.gen(function* () {
        const { end, stdout, stderr } = yield* runProcess(
          argvCommand(command, args, {
            cwd: places.projectDir,
            env,
            extendEnv: false,
          }),
          { input, drainGrace: STDIO_GRACE, maxChars: HOOK_OUTPUT_MAX_CHARS },
        );
        const exited = (exitCode: number | null) =>
          ({ kind: 'exited', exitCode, stdout, stderr }) as const;
        switch (end._tag) {
          // A process the hook left behind may still hold its output. It is
          // not waited for: the hook has exited, so its answer is whole.
          case 'Exited':
          case 'OutputHeld':
            return exited(end.code);
          // Killed by a signal it was not sent by us: the spawner has no
          // exit code to report.
          case 'Signalled':
            return exited(null);
          case 'TimedOut':
            return { kind: 'timeout' } as const;
          case 'SpawnFailed':
            return unstartable(end.error);
          case 'ReadFailed':
            yield* Effect.logWarning(
              `A hook's output could not be read: ${toErrorMessage(end.error)}`,
            );
            return { kind: 'unread' } as const;
          // Its output passed the runner's ceiling, which stopped it.
          case 'LimitExceeded':
            return { kind: 'unread' } as const;
        }
      }),
    ),
    // The deadline covers the whole hook, its data folder and its spawn
    // included; interrupting the runner kills the hook's process group.
    Effect.timeoutOrElse({
      duration: `${hook.timeoutSeconds} seconds`,
      orElse: () => Effect.succeed<HookRun>({ kind: 'timeout' }),
    }),
    Effect.catch((error) => Effect.succeed(unstartable(error))),
  );
});
