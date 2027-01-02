/**
 * What more than one plugin's availability check and card share: the
 * binary probe and a CLI's install commands, which the status line,
 * the card's guide and its install button all read.
 */

// Third-party imports
import { Effect, Result, SemVer, type FileSystem } from 'effect';

// Local imports
import { CommandDirs, IS_WINDOWS, isWsl } from '@texra-ai/worldline/node';
import { packageManagerInstalled } from '@texra/utils/system/toolChecks';

import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** The commands that install a CLI: `brew` where Homebrew is installed
 *  (for a CLI Homebrew ships), `win32` on Windows, `default` anywhere
 *  else. */
export interface InstallCommands {
  readonly default: string;
  readonly brew?: string;
  readonly win32: string;
}

/**
 * Every command in `commands`, one indented line each, labeled with where it
 * applies, for the install guide.
 */
export function installCommandLines(commands: InstallCommands): string {
  const rows = [
    [commands.default, 'macOS, Linux'],
    ...(commands.brew === undefined
      ? []
      : [[commands.brew, 'Homebrew'] as const]),
    [commands.win32, 'Windows'],
  ] as const;
  const width = Math.max(...rows.map(([command]) => command.length));
  return rows
    .map(([command, place]) => `  ${command.padEnd(width)}  (${place})`)
    .join('\n');
}

/**
 * The semver a CLI states in its `--version` output, nothing when the output
 * names none. The output may carry text around the version, so the first
 * `major.minor.patch` it holds is the version.
 */
export const cliVersion = (stdout: string): SemVer.SemVer | undefined => {
  const parsed = SemVer.parse(/\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? '');
  return Result.isSuccess(parsed) ? parsed.success : undefined;
};

/**
 * The availability check shared by the CLI integrations: resolve the native
 * binary, naming the command {@link preferredInstallCommand} picks when it is
 * absent or cannot be used. An installed CLI's status is its account line.
 */
export const probeCliBinary = Effect.fn('probeCliBinary')(function* (config: {
  /** The binary, nothing when it is absent, or why the one found cannot be
   *  used (too old for this integration). */
  findBinary: () => Effect.Effect<
    string | { readonly problem: string } | undefined,
    Error,
    ChildProcessSpawner | FileSystem.FileSystem
  >;
  /** What the missing binary is called in the status line. */
  binaryLabel: string;
  install: InstallCommands;
  accountLine: (
    binaryPath: string,
  ) => Effect.Effect<
    string,
    never,
    ChildProcessSpawner | FileSystem.FileSystem
  >;
}) {
  const found = yield* config.findBinary();
  if (typeof found === 'string')
    return { available: true, statusDetail: yield* config.accountLine(found) };
  const command = yield* preferredInstallCommand(config.install);
  const reason =
    found === undefined
      ? `${config.binaryLabel} not found. Install with:`
      : `${found.problem} Install or update with:`;
  return {
    available: false,
    statusDetail: `${reason} ${command}${isWsl ? ' (run this inside WSL, not on the Windows side)' : ''}`,
  };
});

/**
 * Pick the install command to offer for a CLI on this machine.
 *
 * `npm install -g` assumes Node is on PATH, which desktop-app users who
 * installed TeXRA from a .dmg or .exe often do not have. When the system
 * package manager also ships the CLI, offer that command instead.
 *
 * `win32` takes precedence on Windows: a global npm install leaves only
 * shell shims there, which TeXRA cannot spawn.
 */
export const preferredInstallCommand = (commands: InstallCommands) =>
  Effect.map(CommandDirs, (dirs) => {
    if (IS_WINDOWS) return commands.win32;
    return commands.brew !== undefined &&
      packageManagerInstalled('brew', dirs())
      ? commands.brew
      : commands.default;
  });
