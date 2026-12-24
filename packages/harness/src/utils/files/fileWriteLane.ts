// Node imports
import * as nodePath from 'node:path';

// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - utils
import { type PerKeyLane, withPerKeyLane } from '@utils/core/perKeyQueue';
import { canonicalPathIn } from '@utils/files/canonicalPath';

/**
 * One process-wide lane per file, for every writer that reads a file,
 * decides and writes it back: an approved edit merging onto what is there,
 * an editor's save checking what it last read. Two writers on two maps
 * would each pass their check and the later write would replace the
 * earlier unseen. Keyed by the file's real path (a new file's nearest
 * existing ancestor's, joined with the rest), so a symlink and its target
 * meet on one lane.
 */
const fileWriteLanes = new Map<string, PerKeyLane>();

/** Run `self`, a read, decision and write of `file`, as the file's one
 *  writer in this process. `file` is absolute. */
export const withFileWriteLane =
  (file: string) =>
  <A, E, R>(
    self: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R | FileSystem.FileSystem> =>
    Effect.flatMap(
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        // Only the lane's key: whatever this fails on, the write reports.
        Effect.orElseSucceed(canonicalPathIn(fs, file), () =>
          nodePath.resolve(file),
        ),
      ),
      (key) => self.pipe(withPerKeyLane(fileWriteLanes, key)),
    );
