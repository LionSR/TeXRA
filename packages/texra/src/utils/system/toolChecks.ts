/**
 * Running TeXRA's LaTeX and image tools: the missing-tool and failed-run
 * errors, the version probe the status surfaces report, and the runner every
 * tool call goes through. What each tool is, how it answers a probe and how
 * to install it is the catalog's (`@texra/shared/constants/latexToolchain`).
 */

// Third-party imports
import { Duration, Effect, Schema } from 'effect';

// Local imports
import { redactSecrets } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { appendTail, toErrorMessage } from '@texra-ai/worldline/schemas';
import {
  executeCommand,
  probeVersion,
  type ExecuteCommandBaseOptions,
  whichOnExtendedPath,
} from '@texra-ai/worldline/node';
import { findCommand } from '@texra/utils/system/binaryResolver';
import {
  installAdvice,
  LATEX_TOOL_ENTRIES,
  PLATFORM_PACKAGE_MANAGER,
  SYSTEM_PACKAGE_MANAGERS,
  type LatexToolName,
  type SystemPackageManager,
} from '@texra/shared/constants/latexToolchain';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { osPlatformOf } from '@texra/shared/osPlatform';

/**
 * A tool a call needs is not installed: its name and this platform's install
 * steps. The caller that owns the user-facing message shows it (a command's
 * error report, a tool result, a skipped check's reason).
 */
export class ToolMissing extends Schema.TaggedError<ToolMissing>()(
  'ToolMissing',
  { tool: Schema.String, guide: Schema.String },
) {
  override get message(): string {
    return `${this.tool} is not installed.\n${this.guide}`;
  }
}

/** The characters of a failed run's stderr its message shows: the end,
 *  where a tool says why it stopped, short enough that a notification shows
 *  all of it. The error keeps the whole stderr. */
const STDERR_TAIL_CHARS = 400;

/**
 * A tool ran and did not succeed: which tool, how it ended (its exit code,
 * or the deadline it ran past; neither when it was stopped some other way,
 * which its stderr then says) and its stderr, with secrets redacted, since
 * every caller shows the message as it stands (a command's notice, a tool
 * result, a progress line). `stderr` is whole, for a caller that matches on
 * it; the message shows its end.
 */
export class ToolRunFailed extends Schema.TaggedError<ToolRunFailed>()(
  'ToolRunFailed',
  {
    tool: Schema.String,
    exitCode: Schema.optional(Schema.Int),
    timeoutMs: Schema.optional(Schema.Finite),
    stderr: Schema.String,
  },
) {
  override get message(): string {
    // A timeout's stderr is what the tool printed before it was stopped, or
    // the runner restating the deadline; the deadline is the reason.
    if (this.timeoutMs !== undefined)
      return `${this.tool} timed out after ${Duration.format(Duration.millis(this.timeoutMs))}`;
    const ended =
      this.exitCode === undefined
        ? 'did not finish'
        : `exited with code ${this.exitCode}`;
    return this.stderr
      ? `${this.tool} ${ended}: ${appendTail('', this.stderr, STDERR_TAIL_CHARS)}`
      : `${this.tool} ${ended}`;
  }
}

/**
 * Whether `tool` answers the version probe `args`, spawned directly or at the
 * path `findCommand` resolves. Every call spawns, so a status surface reports
 * what is installed now. A catalog tool is probed through {@link probeTool};
 * a plugin's binary outside the catalog (`wolframscript`) names its own
 * arguments.
 *
 * A report that shows the path and the fallback probe share one lookup,
 * even on a miss. A fresh probe retries it after an installation.
 *
 * A probe that dies (the binary resolution and the PATH build are ordinary
 * code) answers `false`, logged at warn. Interruption is not a defect, so it
 * still unwinds the fiber and kills the spawned probe.
 */
export const probeCommand = Effect.fn('toolChecks.probeCommand')(function* (
  tool: string,
  args: readonly string[],
) {
  const lookup = yield* Effect.cached(findCommand(tool));
  const installed = yield* Effect.gen(function* () {
    let { answered, result } = yield* probeVersion([tool, ...args]);
    if (answered) return true;
    const fallback = yield* lookup;
    if (fallback) {
      ({ answered, result } = yield* probeVersion([
        fallback.command,
        ...fallback.args,
        ...args,
      ]));
      if (answered) return true;
    }
    yield* Effect.logInfo(
      `Tool '${tool}' not detected. Last result: ${result.end._tag === 'Exited' ? `exitCode=${result.end.code}` : result.end._tag}, ` +
        `stdout=${result.stdout.slice(0, 200) || '(empty)'}, ` +
        `stderr=${result.stderr.slice(0, 200) || '(empty)'}`,
    );
    return false;
  }).pipe(
    Effect.catchDefect((err) =>
      Effect.logWarning(
        `Tool check for '${tool}' failed: ${toErrorMessage(err)}`,
      ).pipe(Effect.as(false)),
    ),
    withLogChannel('toolUtils'),
  );
  return {
    installed,
    path: Effect.map(lookup, (found) => found?.resolvedPath),
  };
});

/**
 * A catalog tool must answer its version probe, under its name or an
 * alternate. Other names from the setup assistant are only looked up.
 * Keep the path available for reports without requiring a lookup when a
 * successful version probe already answered the question.
 */
export const probeTool = Effect.fn('toolChecks.probeTool')(function* <
  T extends string,
>(name: T) {
  if (!Object.hasOwn(LATEX_TOOL_ENTRIES, name)) {
    const found = yield* findCommand(name);
    return {
      name,
      installed: found !== null,
      path: Effect.succeed(found?.resolvedPath),
    };
  }
  // cast: hasOwn just found the name among the catalog's keys.
  const { versionArgs = ['--version'], alternates = [] } =
    LATEX_TOOL_ENTRIES[name as LatexToolName];
  const primary = yield* probeCommand(name, versionArgs);
  // Alternates can establish availability. Reports show the path found
  // under the catalog name, including its Windows aliases.
  if (!primary.installed) {
    for (const alternate of alternates) {
      if ((yield* probeCommand(alternate, versionArgs)).installed)
        return { name, installed: true, path: primary.path };
    }
  }
  return { name, ...primary };
});

/** Settings and setup display tool paths in the requested order. */
export const toolReport = Effect.fn('toolChecks.toolReport')(function* <
  T extends string,
>(names: readonly T[]) {
  return yield* Effect.forEach(
    names,
    Effect.fnUntraced(function* (name) {
      const { installed, path } = yield* probeTool(name);
      return { name, installed, path: yield* path };
    }),
    { concurrency: 'unbounded' },
  );
});

/**
 * Run a catalog tool and succeed with its stdout. No probe precedes the run,
 * so an installed tool costs one spawn and nothing is cached. A run that
 * could not start under the tool's name is launched as `findCommand` finds
 * it, which is how the version probe reaches a tool off the PATH or a Perl
 * script: a tool the status surfaces report installed is one that runs.
 * One that still does not start, and does not answer the probe, fails with
 * {@link ToolMissing}. Every other run that did not exit with code 0 fails
 * with {@link ToolRunFailed}.
 *
 * Interruption tears the spawned process down: `executeCommand` is an Effect
 * whose own finalizer terminates the child, so there is nothing to thread.
 */
export const runTool = Effect.fn('toolChecks.runTool')(function* (
  tool: LatexToolName,
  args: readonly string[],
  options: ExecuteCommandBaseOptions,
): Effect.fn.Return<string, ToolMissing | ToolRunFailed, ChildProcessSpawner> {
  let result = yield* executeCommand([tool, ...args], options);
  if (result.success) return result.stdout;
  if (result.end._tag === 'NotStarted') {
    const found = yield* findCommand(tool);
    if (found !== null) {
      result = yield* executeCommand(
        [found.command, ...found.args, ...args],
        options,
      );
      if (result.success) return result.stdout;
    }
  }
  if (result.end._tag === 'NotStarted' && !(yield* probeTool(tool)).installed) {
    return yield* new ToolMissing({
      tool,
      guide: installAdvice(
        LATEX_TOOL_ENTRIES[tool].label ?? tool,
        [tool],
        osPlatformOf(process.platform),
      ).guide,
    });
  }
  const { end } = result;
  return yield* new ToolRunFailed({
    tool,
    ...(end._tag === 'Exited' && { exitCode: end.code }),
    ...(end._tag === 'TimedOut' && { timeoutMs: options.timeout }),
    stderr: redactSecrets(result.stderr),
  });
});

/**
 * Whether this platform's package manager, the one every install command is
 * written for (`installAdvice`), is installed: what `offeredInstallCommand`
 * offers a command on.
 */
export function platformManagerInstalled(appDirs: readonly string[]): boolean {
  return hasPackageManager(
    PLATFORM_PACKAGE_MANAGER[osPlatformOf(process.platform)],
    appDirs,
  );
}

/**
 * Detect the first available package manager on the system.
 * Returns 'brew', 'apt', 'scoop', or null if none found. Each answer is a
 * {@link hasPackageManager} PATH lookup, made on each call.
 */
export function detectPackageManager(
  appDirs: readonly string[],
): SystemPackageManager | null {
  // The platform's own manager first, so a cross-platform install
  // (Linuxbrew on Linux) does not shadow the one the install advice names.
  const first = PLATFORM_PACKAGE_MANAGER[osPlatformOf(process.platform)];
  const managers = [
    first,
    ...SYSTEM_PACKAGE_MANAGERS.filter((name) => name !== first),
  ];

  return managers.find((name) => hasPackageManager(name, appDirs)) ?? null;
}

/**
 * Whether one specific package manager is installed.
 *
 * Callers that only have an install command for some managers need this rather
 * than {@link detectPackageManager}: that one answers "which manager does this
 * platform use", so on a Linux box with both apt and Linuxbrew it returns
 * `apt` and a brew-only command map would never match. The answer is a PATH
 * lookup (about 0.1 ms), not a spawn, made on each ask: its callers are a
 * person's actions (an install click, the git advice, the setup probe), and a
 * manager installed mid-session is seen. `appDirs` is the app's
 * `CommandDirs`. It stays synchronous for the install-command getters, which
 * hold no runtime and compute the directories themselves; a present but
 * broken binary counts as installed, and the install command it picks
 * then fails visibly. Each caller surfaces the boolean (or
 * `detectPackageManager`'s null) itself.
 */
export function hasPackageManager(
  name: SystemPackageManager,
  appDirs: readonly string[],
): boolean {
  return whichOnExtendedPath(name, appDirs) !== null;
}
