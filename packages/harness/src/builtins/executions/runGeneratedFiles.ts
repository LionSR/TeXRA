/**
 * The generated files under a run's storage directory, for the agent-facing
 * `/executions/{id}/files` listing and the CLI's history detail view. A run's
 * records live in the event table, so everything in the directory is the run's
 * own output.
 */

import * as path from 'node:path';

import { Effect, FileSystem, Order, type PlatformError } from 'effect';

import { runDirUnder } from '@common/storage/storageLayout';
import { logFailure } from '@logger/effectLog';
import type { RunFileEntry, RunId } from '@shared/schemas';
import { toPosixPath } from '@utils/core/pathCore';
import { listedEntryGone, meansAbsent } from '@utils/files/fsEntryExists';

const CHANNEL = 'runGeneratedFiles';

/** Scan depth: the run root, its scratch directory, and each subdirectory
 *  an agent gave a piece of work there. */
const RUN_FILE_SCAN_DEPTH = 3;

/**
 * List the generated files under a run's storage directory (`storage` is
 * `WorkspaceRoots.storage`), sorted by path: none when the run has no storage
 * directory at all.
 */
export const listRunGeneratedFiles = Effect.fn('listRunGeneratedFiles')(
  function* (
    runId: RunId,
    storage: string,
  ): Effect.fn.Return<
    RunFileEntry[],
    PlatformError.PlatformError,
    FileSystem.FileSystem
  > {
    const runDir = runDirUnder(storage, runId);
    const files = yield* walkRunStorage(runDir, '', RUN_FILE_SCAN_DEPTH);
    return files.toSorted(Order.mapInput(Order.String, (file) => file.path));
  },
);

const walkRunStorage = Effect.fn('walkRunStorage')(function* (
  basePath: string,
  relativePath: string,
  maxDepth: number,
): Effect.fn.Return<
  RunFileEntry[],
  PlatformError.PlatformError,
  FileSystem.FileSystem
> {
  const fs = yield* FileSystem.FileSystem;
  const fullPath = relativePath ? path.join(basePath, relativePath) : basePath;

  const entries = yield* fs.readDirectory(fullPath).pipe(
    // An unreadable subdirectory is logged and left out, so it does not blank
    // out the rest of the listing. The run directory itself has no rest to
    // keep: its failure propagates rather than reading as "no generated files".
    Effect.catch((error) => {
      if (meansAbsent(error)) return Effect.succeed<string[]>([]);
      if (relativePath === '') return Effect.fail(error);
      return logFailure(
        CHANNEL,
        `Unreadable run directory '${fullPath}'; leaving it out of the listing`,
      )(error).pipe(Effect.as<string[]>([]));
    }),
  );

  const perEntry = yield* Effect.forEach(
    entries,
    Effect.fnUntraced(function* (name) {
      const rawRelative = relativePath ? path.join(relativePath, name) : name;
      const childPath = path.join(basePath, rawRelative);

      const stat = yield* fs
        .stat(childPath)
        .pipe(Effect.catchIf(listedEntryGone, () => Effect.void));
      if (!stat) return [];

      const entryIsDirectory = stat.type === 'Directory';
      const entry: RunFileEntry = {
        path: toPosixPath(rawRelative),
        size: Number(stat.size),
        isDirectory: entryIsDirectory,
      };
      if (!entryIsDirectory || maxDepth <= 1) return [entry];
      const inside = yield* walkRunStorage(basePath, rawRelative, maxDepth - 1);
      // A scratch directory nothing was written to is no generated file.
      return inside.length === 0 ? [] : [entry, ...inside];
    }),
    { concurrency: 8 },
  );
  return perEntry.flat();
});
