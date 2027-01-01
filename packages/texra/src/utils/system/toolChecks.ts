/**
 * Whether TeXRA's LaTeX and image tools are installed: the version probe the
 * status surfaces report. What each tool is, how it answers a probe and how
 * to install it is the catalog's (`@texra/shared/constants/latexToolchain`).
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { probeVersion, whichOnExtendedPath } from '@texra-ai/worldline/node';
import { findCommand } from '@texra/utils/system/binaryResolver';
import {
  LATEX_TOOL_ENTRIES,
  PLATFORM_PACKAGE_MANAGER,
  type LatexToolName,
  type SystemPackageManager,
} from '@texra/shared/constants/latexToolchain';
import { osPlatformOf } from '@texra/shared/osPlatform';

/**
 * Whether `tool` answers the version probe `args`, spawned directly or at the
 * path `findCommand` resolves (`installed`), and that path as a lookup a
 * report runs only when it shows it (`path`). Every call spawns, so a status
 * surface reports what is installed now. A catalog tool is probed through
 * {@link probeTool}; a plugin's binary outside the catalog (`wolframscript`)
 * names its own arguments.
 *
 * A report that shows the path and the fallback probe share one lookup,
 * even on a miss. A fresh probe retries it after an installation.
 *
 * A probe that dies (the binary resolution and the PATH build are ordinary
 * code) answers `installed: false`, logged at warn. Interruption is not a
 * defect, so it still unwinds the fiber and kills the spawned probe.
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
  const { versionArgs, alternates } = LATEX_TOOL_ENTRIES[name as LatexToolName];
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
 * Whether `manager` is installed: on the PATH extended by `appDirs` (the
 * app's `CommandDirs`). A lookup of about 0.1 ms, not a spawn, made on each
 * ask, so a manager installed mid-session is seen. A present but broken
 * binary counts as installed, and the install command it picks then fails
 * visibly.
 */
export function packageManagerInstalled(
  manager: SystemPackageManager,
  appDirs: readonly string[],
): boolean {
  return whichOnExtendedPath(manager, appDirs) !== null;
}

/**
 * Whether this platform's package manager, the one every install command is
 * written for (`installAdvice`), is installed: what `offeredInstallCommand`
 * offers a command on.
 */
export function platformManagerInstalled(appDirs: readonly string[]): boolean {
  return packageManagerInstalled(
    PLATFORM_PACKAGE_MANAGER[osPlatformOf(process.platform)],
    appDirs,
  );
}

/**
 * The first package manager installed, this platform's own first, so a
 * cross-platform install (Linuxbrew on Linux) does not shadow the one the
 * install advice names; null when there is none.
 */
export function detectPackageManager(
  appDirs: readonly string[],
): SystemPackageManager | null {
  const first = PLATFORM_PACKAGE_MANAGER[osPlatformOf(process.platform)];
  const managers = [
    first,
    ...Object.values(PLATFORM_PACKAGE_MANAGER).filter((name) => name !== first),
  ];
  return (
    managers.find((name) => packageManagerInstalled(name, appDirs)) ?? null
  );
}
