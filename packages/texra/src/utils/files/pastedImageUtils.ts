// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Clock, Effect, FileSystem, Option, Schema } from 'effect';

// Local imports
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { PASTED_DIR, isPastedImage } from '@texra/shared/utils/pastedImageName';

const CHANNEL = 'pastedImage';

/**
 * Validate a pasted-image filename received at a trust boundary. Webviews send
 * filenames over IPC, so reject path separators, absolute paths, empty names,
 * and non-TeXRA pasted-image names instead of silently normalizing them.
 */
function pastedImageFileName(fileName: string): string {
  if (
    !fileName ||
    fileName.includes('\0') ||
    path.isAbsolute(fileName) ||
    path.win32.isAbsolute(fileName) ||
    path.posix.basename(fileName) !== fileName ||
    path.win32.basename(fileName) !== fileName ||
    !isPastedImage(fileName)
  ) {
    throw new Error('Invalid pasted image filename.');
  }
  return fileName;
}

const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Delete the files under `directory` older than three days. Never fails the
 * operation that runs it: the listing and every unlink report their cause at
 * warn, and one bad entry does not stop the rest of the sweep. The caller
 * names the log channel.
 */
export const sweepStaleFiles = Effect.fn('sweepStaleFiles')(function* (
  fs: FileSystem.FileSystem,
  directory: string,
) {
  const cutoff = (yield* Clock.currentTimeMillis) - THREE_DAYS_MS;
  const names = yield* fs
    .readDirectory(directory)
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          `Skipped cleanup of ${directory}: ${toErrorMessage(error)}`,
        ).pipe(Effect.as<readonly string[]>([])),
      ),
    );
  yield* Effect.forEach(
    names,
    (name) => {
      const filePath = path.join(directory, name);
      return fs.stat(filePath).pipe(
        Effect.flatMap((stats) => {
          // The stat follows links: a link to a file is swept by its
          // target's age, a link to a directory is not swept at all.
          if (stats.type !== 'File') return Effect.void;
          const mtime = Option.getOrUndefined(stats.mtime)?.getTime() ?? 0;
          return mtime <= cutoff ? fs.remove(filePath) : Effect.void;
        }),
        Effect.catch((error) =>
          Effect.logWarning(
            `Could not remove stale file ${filePath}: ${toErrorMessage(error)}`,
          ),
        ),
      );
    },
    { concurrency: 'unbounded', discard: true },
  );
});

/** Why a pasted image could not be persisted, worded as the host shows it so
 *  the caller yields this failure instead of re-minting one of its own. */
export class PastedImageSaveFailed extends Schema.TaggedError<PastedImageSaveFailed>()(
  'PastedImageSaveFailed',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

const saveFailed = (cause: unknown): PastedImageSaveFailed =>
  new PastedImageSaveFailed({
    message: 'The pasted image could not be saved.',
    cause,
  });

/**
 * Persist pasted image bytes into the shared `pasted/` directory under the
 * session's storage root and return the absolute path. Shared by the extension
 * webview host and the CLI so both produce identical on-disk media files that
 * flow through the same `run/mediaInput` path — no duplicated encoding.
 */
export const savePastedImageBuffer = Effect.fn(
  'pastedImage.savePastedImageBuffer',
)(function* (
  { storage }: Pick<WorkspaceRoots, 'storage'>,
  data: Uint8Array,
  fileName: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const directory = path.join(storage, PASTED_DIR);
  const file = yield* Effect.try({
    try: () => path.join(directory, pastedImageFileName(fileName)),
    catch: saveFailed,
  });
  return yield* Effect.gen(function* () {
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* fs.writeFile(file, data);
    yield* sweepStaleFiles(fs, directory).pipe(withLogChannel(CHANNEL));
    return file;
  }).pipe(Effect.mapError(saveFailed));
});
