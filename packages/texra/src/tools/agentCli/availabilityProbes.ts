/**
 * What more than one plugin's availability check and card share: the
 * binary probe and a CLI's install commands, which the status line,
 * the card's guide and its install button all read.
 */

// Third-party imports
import { Effect, type FileSystem } from 'effect';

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
 * applies: the install guide's list, so the guide names the commands the
 * install button and the status line choose from.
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

/** Appended to install hints when running under WSL, where side matters. */
function wslInstallHint(): string {
  return isWsl ? ' (run this inside WSL, not on the Windows side)' : '';
}

/**
 * The availability check shared by the CLI integrations: resolve the native
 * binary, naming the command {@link preferredInstallCommand} picks when it is
 * absent or cannot be used. An SDK that drives the CLI is bundled with
 * TeXRA, so it is loaded by the call that uses it and never to answer this.
 * An installed CLI's status is its account line.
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
}): Effect.fn.Return<
  { available: boolean; statusDetail: string },
  Error,
  ChildProcessSpawner | FileSystem.FileSystem
> {
  const found = yield* config.findBinary();
  if (typeof found === 'string')
    return { available: true, statusDetail: yield* config.accountLine(found) };
  const command = yield* preferredInstallCommand(config.install);
  return {
    available: false,
    statusDetail:
      found === undefined
        ? `${config.binaryLabel} not found. Install with: ${command}${wslInstallHint()}`
        : `${found.problem} Install or update with: ${command}${wslInstallHint()}`,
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
 * shell shims there, which TeXRA cannot spawn (see vendorPackages.ts).
 *
 * Homebrew is the one manager probed, so a Linux box with both apt and
 * Linuxbrew gets the brew command rather than npm.
 */
export const preferredInstallCommand = (commands: InstallCommands) =>
  Effect.map(CommandDirs, (dirs) => {
    if (IS_WINDOWS) return commands.win32;
    return commands.brew !== undefined &&
      packageManagerInstalled('brew', dirs())
      ? commands.brew
      : commands.default;
  });
