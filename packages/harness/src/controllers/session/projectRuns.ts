/**
 * Across projects, an open session already knows its runs. A cold store
 * needs only the matching starts, their titles, the rows that determine
 * each run's current status and the messages each has yet to read.
 */
import {
  Cause,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  RcMap,
  Schema,
} from 'effect';

import { logFailure, withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import {
  Database,
  type DatabaseOpenFailed,
  ProjectDatabases,
} from '@shared/session/database';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  earliestNoteDue,
  isHeld,
  requireRun,
  runStatusKey,
  type ProjectRun,
  ProjectRunQuerySchema,
  type ProjectRunQuery,
} from '@shared/session/sessionView';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { meansAbsent, pathExists } from '@utils/files/fsEntryExists';

import { databaseLayer } from './databaseLayer';
import { projectStores } from './projectDatabase';
import { cannotOpen } from './storeAside';
import { requiredRead } from './sessionViewLayer';
import { listSessions } from './sessionLayer';
import { SessionWorkspace } from './sessionWorkspace';

const CHANNEL = 'sessionView';

/** Whether this cold read failed because no store is there: its directory
 *  is gone, or SQLite could not open a file that does not exist. SQLite's
 *  CANTOPEN also names a store it may not open (permissions, a bad path),
 *  which stays the read's failure. */
const absent = (
  error: DatabaseOpenFailed,
): Effect.Effect<boolean, never, FileSystem.FileSystem> => {
  if (meansAbsent(error.cause)) return Effect.succeed(true);
  if (!cannotOpen(Cause.fail(error))) return Effect.succeed(false);
  return FileSystem.FileSystem.pipe(
    Effect.flatMap((fs) => pathExists(fs, error.path)),
    Effect.map((exists) => !exists),
    // Unknown: the open's own failure stands.
    Effect.catch((cause) =>
      logFailure(
        CHANNEL,
        `Could not check whether ${error.path} exists`,
      )(cause).pipe(Effect.as(false)),
    ),
  );
};

/** Read without creating stores. A damaged or inaccessible project is
 *  reported separately so the remaining projects are still available. */
export const projectRuns = Effect.fn('projectRuns')(function* (
  storageRoot: string,
  query: ProjectRunQuery,
) {
  const databases = yield* ProjectDatabases;
  const held = new Map(
    (yield* listSessions).map((session) => [
      Context.get(session, SessionRoots).storage,
      Context.get(session, SessionViewAccess).reader,
    ]),
  );
  const { prefix = '', limit = Number.MAX_SAFE_INTEGER } =
    Schema.decodeUnknownSync(ProjectRunQuerySchema)(query);
  let remaining = limit;
  const runs: ProjectRun[] = [];
  for (const { workspace, storage } of yield* projectStores(storageRoot)) {
    const active = held.get(storage);
    if (!active && limit === 0) continue;
    const view = active
      ? {
          historyId: active.historyId,
          listing: active.current().listing,
        }
      : yield* Effect.gen(function* () {
          const current = yield* RcMap.getOption(databases, storage);
          const database = Option.isSome(current)
            ? current.value
            : Context.get(
                yield* Layer.build(
                  databaseLayer('existing').pipe(
                    Layer.provide(Layer.succeed(SessionWorkspace)({ storage })),
                  ),
                ),
                Database,
              );
          const rows = yield* requiredRead(
            database.readProjectRuns({ prefix, limit }),
          );
          return {
            historyId: database.historyId,
            listing: makeSessionViewUpdater().apply(
              rows.map((event) => ({ _tag: 'event', read: 'listing', event })),
            ).view.listing,
          };
        }).pipe(
          Effect.scoped,
          Effect.catch((error) =>
            Effect.flatMap(absent(error), (gone) =>
              gone ? Effect.void : Effect.fail(error),
            ),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning(
              `Leaving ${workspace} out of the project list: its store could not be read`,
              cause,
            ).pipe(withLogChannel(CHANNEL)),
          ),
        );
    if (!view) continue;
    for (const id of view.listing.order) {
      if (active && !id.startsWith(prefix)) continue;
      const run = requireRun(view.listing, id);
      const live = isHeld(run);
      if (live) remaining -= 1;
      const noteDue = earliestNoteDue(run);
      runs.push({
        workspace,
        historyId: view.historyId,
        createdAt: run.createdAt,
        runId: id,
        label: run.title,
        statusKey: runStatusKey(run),
        launchedAt: run.launchedAt,
        live,
        ...(noteDue !== undefined && { noteDue }),
      });
    }
  }
  // Commit order breaks ties inside a project. Only wall time is comparable
  // across stores. Cold projects have no live runs, so none can contribute
  // more than the requested limit to the final result.
  runs.sort((a, b) => b.launchedAt - a.launchedAt);
  if (runs.length <= limit) return runs;
  return runs.filter((run) => {
    if (run.live) return true;
    if (remaining <= 0) return false;
    remaining -= 1;
    return true;
  });
});
