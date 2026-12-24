/**
 * The generated files under a run's storage directory.
 *
 * One walk, two renderings: the agent-facing `/executions/{id}/files` listing
 * in `ExecutionsTool` and the CLI's history detail view share it, so a run
 * lists the same files in the same order whoever asks.
 *
 * A run's records live in the event table, so everything left in the
 * directory is the run's own output.
 */

import * as path from 'node:path';

import { Effect, FileSystem, Order, type PlatformError } from 'effect';

import { runDirUnder } from '@common/storage/storageLayout';
import { logFailure } from '@logger/effectLog';
import type { RunFileEntry, RunId } from '@shared/schemas';
// toPosixPath also resolves `.`/`..` segments beyond a bare slash swap; safe
// here since the input is a storage-relative path produced by the walk
// below, not raw user input.
import { toPosixPath } from '@utils/core/pathCore';
import { listedEntryGone, meansAbsent } from '@utils/files/fsEntryExists';

const CHANNEL = 'runGeneratedFiles';

/** Scan depth: the run root, its scratch directory, and each subdirectory
 *  an agent gave a piece of work there. */
const RUN_FILE_SCAN_DEPTH = 3;

/**
 * List the generated files under a run's storage directory, sorted by
 * path. Returns `[]` when the run has no storage directory at all.
 *
 * `storage` is the session's storage directory (`WorkspaceRoots.storage`),
 * taken as data rather than from an ambient session scope a fiber's
 * continuation may not carry, so a host holding one session per open project
 * walks the storage of the session it names.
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
    // Deliberately warn-and-continue rather than rethrow: an unreadable
    // subdirectory must not blank out the rest of the listing. A missing
    // directory is the expected "nothing persisted here" case; any other read
    // failure (permissions, corrupt storage) leaves the directory out, but
    // loudly: the warn is the surfacing mechanism.
    // The run directory itself has no rest to keep: its failure propagates
    // rather than reading as "no generated files".
    Effect.catch((error) => {
      if (meansAbsent(error)) return Effect.succeed<string[]>([]);
      if (relativePath === '') return Effect.fail(error);
      return logFailure(
        CHANNEL,
        `Unreadable run directory '${fullPath}'; leaving it out of the listing`,
      )(error).pipe(Effect.as<string[]>([]));
    }),
  );

  // Each entry is read concurrently; the caller sorts the listing.
  const perEntry = yield* Effect.forEach(
    entries,
    Effect.fnUntraced(function* (name) {
      const rawRelative = relativePath ? path.join(relativePath, name) : name;
      const childPath = path.join(basePath, rawRelative);

      const stat = yield* fs
        .stat(childPath)
        .pipe(Effect.catchIf(listedEntryGone, () => Effect.void));
      if (!stat) return [];

      // The entry's kind comes from the stat that already ran, which follows
      // a symlink to what it points at.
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
