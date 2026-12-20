/**
 * What more than one plugin's availability check and card share: the
 * SDK-and-binary probe and a CLI's install commands, which the status line,
 * the card's guide and its install button all read.
 */

// Third-party imports
import { Effect, type FileSystem } from 'effect';

// Local imports
import {
  IS_WINDOWS,
  runsInWsl,
  whichOnExtendedPath,
} from '@texra-ai/worldline/node';
import { toErrorMessage, causeChain } from '@texra-ai/worldline/schemas';
import { ToolProbeFailed } from '@texra-ai/worldline/plugins';
import { commandDirs } from '@texra/platform/defaults/commandDirs';
import { isModuleNotFoundError } from './vendorPackages';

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
  return runsInWsl() ? ' (run this inside WSL, not on the Windows side)' : '';
}

/** Resolved status of an SDK-backed CLI integration for the dashboard. */
type SdkBinaryStatus =
  | { ok: false; message: string }
  | { ok: true; binaryPath: string };

/**
 * Human-readable probe shared by the SDK-backed CLI integrations: import
 * the SDK, then resolve the native binary (naming the command
 * {@link preferredInstallCommand} picks when it is absent). A missing package reads as the
 * importer's own install guidance, found on the cause chain's error code
 * rather than in the message text. Callers own only the final "ready" line.
 */
export const probeSdkBinaryStatus = Effect.fn('probeSdkBinaryStatus')(
  function* (config: {
    importSdk: () => Effect.Effect<unknown, Error>;
    findBinary: () => Effect.Effect<
      string | undefined,
      Error,
      ChildProcessSpawner | FileSystem.FileSystem
    >;
    importFailedLabel: string;
    /** What the missing binary is called in the status line. */
    binaryLabel: string;
    install: InstallCommands;
  }): Effect.fn.Return<
    SdkBinaryStatus,
    ToolProbeFailed,
    ChildProcessSpawner | FileSystem.FileSystem
  > {
    // Only the import is classified into a message; a binary-resolution
    // failure stays on the error channel.
    const importFailure = yield* Effect.suspend(config.importSdk).pipe(
      Effect.match({
        onSuccess: () => undefined,
        onFailure: (cause) => {
          const message = toErrorMessage(cause);
          return causeChain(cause).some(isModuleNotFoundError)
            ? message
            : `${config.importFailedLabel}: ${message}`;
        },
      }),
    );
    if (importFailure !== undefined) {
      return { ok: false as const, message: importFailure };
    }

    const binaryPath = yield* config
      .findBinary()
      .pipe(
        Effect.mapError(
          (cause) =>
            new ToolProbeFailed({ message: toErrorMessage(cause), cause }),
        ),
      );
    if (!binaryPath) {
      return {
        ok: false as const,
        message: `${config.binaryLabel} not found. Install with: ${preferredInstallCommand(config.install)}${wslInstallHint()}`,
      };
    }
    return { ok: true as const, binaryPath };
  },
);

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
 *
 * Definitions call this from an `actions` getter so the probe stays
 * lazy: it runs when an install action or a "not found" status reads the
 * command.
 */
export function preferredInstallCommand(commands: InstallCommands): string {
  if (IS_WINDOWS) return commands.win32;
  // A getter holds no runtime to read `CommandDirs` from.
  return commands.brew !== undefined &&
    whichOnExtendedPath('brew', commandDirs()) !== null
    ? commands.brew
    : commands.default;
}
