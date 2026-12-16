/** Remove generated files and stored rows only for committed deletion markers. */
import * as path from 'node:path';

import {
  Effect,
  Queue,
  FileSystem,
  type PlatformError,
  Schema,
  type Scope,
} from 'effect';

import { WORKSPACE_STORAGE_LAYOUT } from '@common/storage/storageLayout';
import { logFailure, withLogChannel } from '@logger/effectLog';
import type { RunId } from '@shared/schemas';
import type { RowOf } from '@shared/session/runRowsShape';
import { Database } from '@shared/session/database';
import { SessionWorkspace } from './sessionWorkspace';
import { meansAbsent } from '@utils/files/fsEntryExists';
import { isPathWithin } from '@utils/core/pathCore';

const CHANNEL = 'DeletionCleanup';

/** A run's generated files were left in place: the storage root no longer
 *  resolves to the directory the deletion was accepted against. */
class CleanupRejected extends Schema.TaggedError<CleanupRejected>()(
  'CleanupRejected',
  { message: Schema.String },
) {}

/**
 * Remove each run's run directory under the storage root it was
 * accepted against.
 *
 * Both the storage root and its runs directory are resolved with `realPath`,
 * and the runs directory must resolve to itself: a root that was replaced by
 * a link to somewhere else is refused rather than followed, so a swapped
 * storage directory can never redirect deletion outside accepted storage.
 * Each target is then checked to fall inside the resolved runs directory.
 *
 * A rejection fails, which leaves the deletion record closed and pending
 * instead of collected, so the same deletion marker retries once the root is
 * sane.
 *
 * This is resolve-then-check, not the handle-confined deletion the retired
 * native addon performed: a root replaced in the window *between* the resolve
 * and the removal is no longer detected.
 */
const removeRunDirectories: (
  fs: FileSystem.FileSystem,
  storage: string,
  runIds: readonly RunId[],
) => Effect.Effect<void, PlatformError.PlatformError | CleanupRejected> =
  Effect.fn('removeRunDirectories')(
    function* (
      fs: FileSystem.FileSystem,
      storage: string,
      runIds: readonly RunId[],
    ) {
      const runs = path.join(
        yield* fs.realPath(storage),
        WORKSPACE_STORAGE_LAYOUT.runs,
      );
      // Fails NotFound when the runs directory is absent, which the catch
      // below reads as "nothing generated to remove".
      if ((yield* fs.realPath(runs)) !== runs) {
        return yield* new CleanupRejected({
          message: `Refusing generated-file cleanup: ${runs} does not resolve to itself`,
        });
      }
      yield* Effect.forEach(
        runIds,
        (runId) => {
          const target = path.join(runs, runId);
          if (!isPathWithin(runs, target)) {
            return Effect.logWarning(
              `Refusing to remove ${target}: outside the accepted storage root`,
            ).pipe(withLogChannel(CHANNEL));
          }
          return fs.remove(target, { recursive: true, force: true });
        },
        { concurrency: 8, discard: true },
      );
    },
    // Uninterruptible where it runs: the store's `collect` masks the
    // cleanup it is handed, then marks the deletion collected.
    Effect.catchIf(meansAbsent, () => Effect.void),
  );

/** A run's deletion marker. */
type RemovalMarker = RowOf<'run.removed'>;

/** The session's deletion collector ({@link deletionCollector}). */
interface DeletionCollector {
  /** One pass over the markers the store holds pending: those an earlier
   *  session committed and did not collect (the session runs it at open). */
  readonly pending: Effect.Effect<void>;
  /** Collect `marker`, which just committed: the session's delivery of its
   *  committed rows hands each one here. One past the collector's bound
   *  waits in the store for the next open's pass, and says so. */
  readonly removed: (marker: RemovalMarker) => Effect.Effect<void>;
}

/**
 * The session's deletion collector, bound to the caller's scope: one fiber
 * there collects each marker handed to `removed`, in commit order. Every
 * step of a collection may run twice (the open's pass and the fiber can both
 * take a marker), so such a marker collects once; a failed record
 * stays closed and pending for the next session's pass, and a failed read
 * of the records is logged.
 */
export const deletionCollector = Effect.fn('deletionCleanup.deletionCollector')(
  function* (): Effect.fn.Return<
    DeletionCollector,
    never,
    Database | SessionWorkspace | FileSystem.FileSystem | Scope.Scope
  > {
    const database = yield* Database;
    const { storage } = yield* SessionWorkspace;
    const fs = yield* FileSystem.FileSystem;
    const collect = (marker: RemovalMarker) =>
      database.deletions
        .collect(marker, (ids) => removeRunDirectories(fs, storage, ids))
        .pipe(
          Effect.catch(
            logFailure(
              CHANNEL,
              `Deletion cleanup remains pending for ${marker.aggregateId}`,
            ),
          ),
        );
    // Bounded: a marker the queue refuses stays pending in the store, and
    // the next open's `pending` pass collects it.
    const markers = yield* Queue.dropping<RemovalMarker>(256);
    yield* Effect.forkScoped(
      Effect.forever(Effect.flatMap(Queue.take(markers), collect)),
    );
    const pending = Effect.gen(function* () {
      for (const marker of yield* database.deletions.pending())
        if (marker.type === 'run.removed') yield* collect(marker);
    }).pipe(
      Effect.catch(logFailure(CHANNEL, 'Deletion records could not be read.')),
    );
    return {
      pending,
      removed: (marker) =>
        Effect.flatMap(Queue.offer(markers, marker), (queued) =>
          queued
            ? Effect.void
            : Effect.logWarning(
                `Deletion cleanup for ${marker.aggregateId} waits for the next open: the collector did not take it`,
              ).pipe(withLogChannel(CHANNEL)),
        ),
    };
  },
);
