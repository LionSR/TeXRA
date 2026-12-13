// Running an installed plugin's Claude Code command hooks, and what their
// trust covers. A hook is third-party code, so it never loads in process: it
// runs as a child process in its own process group, with a scrubbed
// environment, the workspace root as its cwd and a timeout, and the whole
// group is killed when the hook times out, its caller is interrupted, or it
// exits. What it prints is read by `./hookProtocol`.

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Clock, Effect, FileSystem, Option } from 'effect';

// Local imports - utilities
import { toErrorMessage } from '@utils/errors/errorMessage';
import { sha256Hex } from '@utils/core/idHash';
import { isPathWithin } from '@utils/core/pathCore';
import { realPathIfPresent } from '@utils/files/fsEntryExists';
import {
  CommandDirs,
  homeDirectory,
  IS_WINDOWS,
  namesPath,
  whichOnExtendedPath,
  withExtendedPath,
} from '@utils/system/platformPaths';
import { runProcess } from '@utils/system/execUtils';
import { argvCommand } from '@utils/system/windowsCommandLine';

// Local imports - this module's neighbours
import { PluginError } from './pluginManifest';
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

// --------------------------------------------------------------------- trust

/** A word of a static command: only characters no shell treats specially. */
const PLAIN_WORD = /^[\w./:=+,@%-]+$/;

/** The plugin root, as a shell-form word may spell it. */
const ROOT_PLACEHOLDER = /"\$\{CLAUDE_PLUGIN_ROOT\}"|\$\{CLAUDE_PLUGIN_ROOT\}/g;

/** Programs that run code their arguments name or hold: a script path must
 *  follow them, and none of their inline-code flags may. */
const INTERPRETERS = new Set(
  'sh bash zsh dash ksh fish node nodejs deno bun python ruby perl php pwsh powershell osascript tclsh lua rscript julia'.split(
    ' ',
  ),
);

/** Programs that run another program chosen at run time. */
const LAUNCHERS = new Set(
  'env xargs npx pnpx bunx uvx uv sudo doas nohup exec eval source . command time timeout nice npm pnpm yarn make git'.split(
    ' ',
  ),
);

/** Flags that hand an interpreter code inline, or a module to find. */
const INLINE_CODE = new Set(
  '-c -e -E -p -m -r -x --eval --print --command --require --import --loader -Command -EncodedCommand'.split(
    ' ',
  ),
);

/** A file a static hook runs, as its trust pins it. */
type PinnedFile =
  /** Named by path, outside the plugin (directly or through a symlink):
   *  pinned by content, or as missing. */
  | {
      readonly kind: 'external';
      readonly path: string;
      readonly sha256: string | null;
    }
  /** The program, found on PATH: pinned by path, size and date. */
  | {
      readonly kind: 'program';
      readonly path: string;
      readonly size: number;
      readonly mtimeMs: number | null;
    };

/** What trust can pin of one hook. */
export type HookPin =
  /** Its program and scripts resolve without running a shell: each file
   *  outside the plugin is pinned (the plugin's own files are in its
   *  digest). */
  | { readonly kind: 'static'; readonly files: readonly PinnedFile[] }
  /** It expands, substitutes, chains, names a workspace path or hands an
   *  interpreter code: what it runs cannot be pinned, so trust covers its
   *  exact text, and only that. */
  | { readonly kind: 'dynamic'; readonly reason: string };

const dynamic = (reason: string) =>
  Effect.succeed({ kind: 'dynamic', reason } as const);

/**
 * Classify `hook` conservatively and pin what a static one runs. A shell-form
 * command is static only when every word is plain (no quoting, expansion,
 * substitution, globbing, redirection or operator), the plugin root quoted
 * or safe as spelled; an exec-form command only when no word names the
 * workspace or the plugin's data. Either way the program must be an
 * absolute path or a name on PATH, a program that launches another is
 * dynamic, and an interpreter must be given a script by absolute path and
 * no inline code. Every path word must be absolute; a path that leaves the
 * plugin, directly or through a symlink, is pinned by content.
 */
export const pinHook = Effect.fn('pluginHooks.pin')(
  function* (root: string, hook: ConfiguredHook) {
    const fs = yield* FileSystem.FileSystem;
    let words: string[];
    if (hook.args === undefined) {
      words = [];
      for (const raw of hook.command.trim().split(/\s+/)) {
        // Unquoted, the root is word-split and globbed: plain only if it is.
        const unquoted = raw
          .replaceAll('"${CLAUDE_PLUGIN_ROOT}"', '')
          .includes('${CLAUDE_PLUGIN_ROOT}');
        const marked = raw.replaceAll(ROOT_PLACEHOLDER, '\0');
        if (
          (unquoted && !PLAIN_WORD.test(root)) ||
          !PLAIN_WORD.test(marked.replaceAll('\0', 'x'))
        )
          return yield* dynamic(
            `the word ${JSON.stringify(raw)} is expanded or interpreted by the shell`,
          );
        words.push(marked.replaceAll('\0', () => root));
      }
    } else {
      words = [hook.command, ...hook.args];
      const named = words.find((word) =>
        /CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_DATA/.test(word),
      );
      if (named !== undefined)
        return yield* dynamic(
          `${JSON.stringify(named)} names a workspace or data path`,
        );
      words = words.map((word) => expand(word, { pluginRoot: root }));
    }
    const [program = '', ...args] = words;
    // `python3.12`, `node22`, `npx.cmd` and `Node.exe` are the programs
    // their bare names are: Windows and macOS find a program in any case.
    const name = path
      .basename(program)
      .toLowerCase()
      .replace(/\.(?:exe|cmd|bat)$/, '')
      .replace(/\d[\d.]*$/, '');
    if (LAUNCHERS.has(name))
      return yield* dynamic(`${name} runs a program chosen when it runs`);
    // A flag may carry its value in the same word (`--import=tsx`, `-mpkg`)
    // or stand among other short flags (`bash -lc`, `python3 -uc`).
    const inline = args.find(
      (arg) =>
        INLINE_CODE.has(arg.split('=', 1)[0] ?? arg) ||
        (/^-[A-Za-z]/.test(arg) &&
          [...arg.slice(1)].some((letter) => INLINE_CODE.has(`-${letter}`))),
    );
    if (INTERPRETERS.has(name)) {
      if (inline !== undefined)
        return yield* dynamic(`${name} ${inline} runs code given inline`);
      const script = args.find((arg) => !arg.startsWith('-'));
      if (script === undefined || !path.isAbsolute(script))
        return yield* dynamic(`${name} is not given a script by absolute path`);
    }
    const realRoot = yield* fs.realPath(root);
    const files: PinnedFile[] = [];
    if (!namesPath(program)) {
      // `runHook` spawns on the process PATH, or `/usr/bin:/bin` when it is
      // unset, extended as an MCP server's is. Pin only when that is the PATH
      // searched here, so the hook runs the binary it pinned.
      if (process.env.PATH === undefined)
        return yield* dynamic(`${program}: PATH is not set`);
      const found = whichOnExtendedPath(program, (yield* CommandDirs)());
      if (found === null)
        return yield* dynamic(`${program} is not a program on PATH`);
      const info = yield* fs.stat(found);
      files.push({
        kind: 'program',
        path: found,
        size: Number(info.size),
        mtimeMs: Option.getOrUndefined(info.mtime)?.getTime() ?? null,
      });
    }
    for (const word of words) {
      if (!namesPath(word)) continue;
      if (!path.isAbsolute(word))
        return yield* dynamic(`${word} is a path relative to the workspace`);
      const real = yield* realPathIfPresent(fs, word);
      if (real !== undefined && isPathWithin(realRoot, real)) continue;
      const info = real === undefined ? undefined : yield* fs.stat(real);
      files.push({
        kind: 'external',
        path: real ?? word,
        sha256:
          info?.type === 'File' && real !== undefined
            ? sha256Hex(yield* fs.readFile(real))
            : null,
      });
    }
    return { kind: 'static', files } as const satisfies HookPin;
  },
  Effect.mapError(
    (error) =>
      new PluginError({
        message: `Could not read what a plugin's hook runs: ${error.message}`,
      }),
  ),
);

// ----------------------------------------------------------------------- run

/** How long, once the hook exits, its pipes may take to drain: a background
 *  child still holding them is not waited for, and dies with the group. */
const STDIO_GRACE = '250 millis';

/** Characters of a hook's stream kept before the hook is stopped and read
 *  as cut: its protocol reads a few thousand, and hooks are third-party code
 *  run concurrently, so the command ceiling is far too much to hold. */
const HOOK_OUTPUT_MAX_CHARS = 1_000_000;

/**
 * Run one command hook with `input` on stdin, as a child process of the
 * caller's fiber: shell form (`hookShell() -c`) or exec form, in
 * `places.projectDir`, with only `PATH` (extended with `CommandDirs`, the
 * PATH `pinHook` resolved on), `HOME` and the `CLAUDE_*` placeholders in its
 * environment — never the process's API keys. It is spawned in its own
 * process group. Its output is read until it exits (and briefly after), up
 * to `HOOK_OUTPUT_MAX_CHARS` a stream, past which it is stopped and read as
 * cut; the scope then closes, which kills the whole group (SIGTERM, then
 * SIGKILL), as does a timeout or an interrupt, whether or not the pipes
 * closed. Never fails: a process that cannot start is an `unstartable` run.
 */
export const runHook = Effect.fn('pluginHooks.run')(function* (
  hook: ConfiguredHook,
  input: string,
  places: HookPlaces,
): Effect.fn.Return<
  { readonly run: HookRun; readonly durationMs: number },
  never,
  ChildProcessSpawner | FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const started = yield* Clock.currentTimeMillis;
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
    return {
      run: { kind: 'unstartable', message: `${hook.command}: ${NO_SHELL}` },
      durationMs: 0,
    };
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
  const run: HookRun = yield* fs
    .makeDirectory(places.pluginData, { recursive: true })
    .pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const { end, stdout, stderr } = yield* runProcess(
            argvCommand(command, args, {
              cwd: places.projectDir,
              env,
              extendEnv: false,
              detached: true,
            }),
            { input, drainGrace: STDIO_GRACE, maxChars: HOOK_OUTPUT_MAX_CHARS },
          );
          const exited = (exitCode: number | null, cut: boolean) =>
            ({ kind: 'exited', exitCode, stdout, stderr, cut }) as const;
          switch (end._tag) {
            case 'Exited':
              return exited(end.code, false);
            // Killed by a signal it was not sent by us: the spawner has no
            // exit code to report.
            case 'Signalled':
              return exited(null, false);
            case 'TimedOut':
              return { kind: 'timeout' } as const;
            case 'SpawnFailed':
              return unstartable(end.error);
            case 'ReadFailed':
              yield* Effect.logWarning(
                `A hook's output could not be read: ${toErrorMessage(end.error)}`,
              );
              return exited(null, true);
            // A background child still holding the pipes is not waited for,
            // and dies with the group.
            case 'OutputHeld':
              return exited(end.code, true);
            // Its output passed the runner's ceiling, which stopped it.
            case 'LimitExceeded':
              return exited(null, true);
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
  const durationMs = (yield* Clock.currentTimeMillis) - started;
  return { run, durationMs };
});
