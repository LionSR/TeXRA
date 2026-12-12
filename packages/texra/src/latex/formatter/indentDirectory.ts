import * as path from 'node:path';

import {
  Array as Arr,
  Effect,
  FileSystem,
  Path,
  PlatformError,
  Result,
} from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { entryTypeIn } from '@texra-ai/worldline/node';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { FILE_HANDLING_RULES } from '@texra/common/files/fileHandlingRules';
import { LATEX_EXTENSIONS } from '@texra/shared/latexFileTypes';
import type { FileFilterConfig } from '@texra/common/files/fileListingRules';
import { listWorkspaceFiles } from '@texra/common/files/workspaceFileListing';

import { LATEX_COMMANDS_CHANNEL as CHANNEL } from '../latexLogging';
import { LatexProgress } from '../progress';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { LatexFormatter } from './texFormatter';
import type { ToolMissing } from '@texra/utils/system/toolChecks';

/** Every LaTeX file outside the directories bulk operations skip. */
const TEX_SOURCES: FileFilterConfig = {
  include: [...LATEX_EXTENSIONS],
  excludeExtensions: [],
  excludeDirs: [...FILE_HANDLING_RULES.ignored.bulkOperationDirectories],
  excludeKeywords: [],
  excludeFiles: [],
};

export type IndentLatexResult =
  | {
      status: 'formatted';
      count: number;
      /** The files the formatter ran on and failed, each with why. */
      failed: readonly { readonly file: string; readonly reason: string }[];
    }
  | { status: 'disabled' }
  | { status: 'missing-config'; configPath: string }
  | { status: 'error'; error: PlatformError.PlatformError | ToolMissing };

/**
 * Formats LaTeX files in a directory and its subdirectories
 * @param workspaceRoot The cwd the formatter runs in, held by the caller as
 * data.
 * @param formatter The resolved formatter, or null when formatting is disabled.
 * The caller resolves it from its own workspace configuration
 * (`resolveLatexFormatter(roots)`), so this never reads the roots the
 * calling fiber happens to carry.
 * @param directory The absolute directory to process.
 * @returns The formatting outcome
 */
export const indentLatexFilesInDirectory = Effect.fn(
  'latex.indentLatexFilesInDirectory',
)(function* (
  workspaceRoot: string,
  formatter: LatexFormatter | null,
  directory: string,
): Effect.fn.Return<
  IndentLatexResult,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner
> {
  yield* Effect.logDebug(
    `Starting LaTeX indentation process for directory: ${directory}`,
  );

  if (!formatter) {
    yield* Effect.logDebug('LaTeX formatter disabled; skipping indentation');
    return { status: 'disabled' };
  }
  const { id, configPath: config, run: formatFileAt } = formatter;
  yield* Effect.logDebug(`Formatter: ${id}, Config: ${config}`);
  const progress = yield* LatexProgress;

  const fs = yield* FileSystem.FileSystem;
  if (config && (yield* entryTypeIn(fs, config)) === undefined) {
    yield* Effect.logError(`Formatter config file not found at ${config}`);
    return { status: 'missing-config', configPath: config };
  }

  const formatFile = Effect.fn('latex.indentFile')(function* (
    fullPath: string,
  ) {
    progress(`Indenting ${path.basename(fullPath)}...`, 0);
    yield* Effect.logDebug(`Processing file: ${fullPath}`);

    // A failed run is that file's reason. A missing formatter fails the walk
    // with its `ToolMissing`, once, rather than once per file.
    return yield* formatFileAt(fullPath, workspaceRoot).pipe(
      Effect.andThen(Effect.logInfo(`Successfully formatted: ${fullPath}`)),
      Effect.as(Result.succeed(fullPath)),
      Effect.catchTag('ToolRunFailed', (failure) =>
        Effect.logError(
          `Failed to format ${fullPath}: ${failure.message}`,
        ).pipe(
          Effect.as(Result.fail({ file: fullPath, reason: failure.message })),
        ),
      ),
    );
  });

  // The formatter rewrites what the walk finds, so links are skipped: it
  // never formats a file outside the directory it was given.
  return yield* listWorkspaceFiles({
    root: directory,
    configs: [TEX_SOURCES],
    links: 'skip',
  }).pipe(
    Effect.flatMap(([{ files }]) =>
      Effect.forEach(files, (file) => formatFile(path.join(directory, file))),
    ),
    Effect.flatMap((outcomes) => {
      const [indented, failed] = Arr.separate(outcomes);
      return Effect.logInfo(
        `${indented.length} LaTeX files have been formatted in ${directory}`,
      ).pipe(
        Effect.as<IndentLatexResult>({
          status: 'formatted',
          count: indented.length,
          failed,
        }),
      );
    }),
    Effect.catch((err) =>
      Effect.logError(
        `Error during indentation process: ${toErrorMessage(err)}`,
      ).pipe(
        Effect.as({ status: 'error', error: err } satisfies IndentLatexResult),
      ),
    ),
  );
}, withLogChannel(CHANNEL));
