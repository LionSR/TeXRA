/**
 * Across projects, an open session already knows its runs. A cold store
 * needs only the matching starts, their titles and the rows that determine
 * each run's current status.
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
import { NonNegativeIntSchema } from '@shared/schemas';
import {
  Database,
  type DatabaseOpenFailed,
  type ProjectRunQuery,
  ProjectDatabases,
} from '@shared/session/database';
import { SessionViewAccess } from '@shared/session/runHistory';
import { requireRun, type RunView } from '@shared/session/sessionView';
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

/** A top-level run, its project folder and its current status. */
export type ProjectRun = Pick<
  RunView,
  | 'id'
  | 'identity'
  | 'title'
  | 'launchedAt'
  | 'position'
  | 'outcome'
  | 'holder'
  | 'approval'
  | 'turn'
  | 'forkPoint'
> & {
  readonly workspace: string;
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
      Context.get(session, SessionViewAccess).current,
    ]),
  );
  const { prefix = '' } = query;
  const limit = Schema.decodeUnknownSync(NonNegativeIntSchema)(
    query.limit ?? Number.MAX_SAFE_INTEGER,
  );
  let remaining = limit;
  const runs: ProjectRun[] = [];
  for (const { workspace, storage } of yield* projectStores(storageRoot)) {
    const active = held.get(storage)?.();
    if (!active && limit === 0) continue;
    const view =
      active ??
      (yield* Effect.gen(function* () {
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
        return yield* requiredRead(database.readProjectRuns({ prefix, limit }));
      }).pipe(
        Effect.scoped,
        Effect.map((rows) =>
          makeSessionViewUpdater().apply(
            rows.map((event) => ({ _tag: 'event', read: 'listing', event })),
          ),
        ),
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
      ));
    if (!view) continue;
    for (const id of view.order) {
      if (active && !id.startsWith(prefix)) continue;
      const run = requireRun(view, id);
      if (run.holder === 'here') remaining -= 1;
      runs.push({
        workspace,
        id: run.id,
        identity: run.identity,
        title: run.title,
        launchedAt: run.launchedAt,
        position: run.position,
        outcome: run.outcome,
        holder: run.holder,
        approval: run.approval,
        turn: run.turn,
        forkPoint: run.forkPoint,
      });
    }
  }
  // Commit order breaks ties inside a project. Only wall time is comparable
  // across stores. Cold projects have no live runs, so none can contribute
  // more than the requested limit to the final result.
  runs.sort((a, b) => b.launchedAt - a.launchedAt);
  return runs.filter((run) => {
    if (run.holder === 'here') return true;
    if (remaining <= 0) return false;
    remaining -= 1;
    return true;
  });
});
