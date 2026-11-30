import * as path from 'node:path';

import { Effect, FileSystem } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { runTool } from '@texra/utils/system/toolChecks';
import { LATEX_COMMANDS_CHANNEL as CHANNEL } from '../latexLogging';

/**
 * `workspaceRoot` is the root a relative `filePath` resolves against and the
 * cwd latexindent runs in, and `latexindentConfig` the configured config-file
 * path — the caller's own session root and configuration, held as data, not
 * the roots the calling fiber happens to carry.
 */
export const runLatexIndent = Effect.fn('latex.runLatexIndent')(
  function* (
    filePath: string,
    workspaceRoot: string | undefined,
    latexindentConfig: string,
  ) {
    const absolutePath =
      path.isAbsolute(filePath) || !workspaceRoot
        ? filePath
        : path.join(workspaceRoot, filePath);

    const fs = yield* FileSystem.FileSystem;
    const artifacts = yield* fs.makeTempDirectoryScoped({
      prefix: 'texra-latexindent-',
    });
    // latexindent's -c takes a directory with a trailing forward slash and
    // writes both its backups and its log there.
    const args = ['-w', '-s', `-c=${artifacts}/`];
    if (latexindentConfig) {
      args.push(`-l=${latexindentConfig}`);
    }
    args.push(absolutePath);

    const { success } = yield* runTool('latexindent', args, {
      cwd: workspaceRoot,
    });

    if (success) {
      yield* Effect.logInfo(`Indented ${absolutePath}`);
    }
    return success;
  },
  Effect.scoped,
  withLogChannel(CHANNEL),
);
