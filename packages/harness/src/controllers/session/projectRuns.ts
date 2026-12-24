/**
 * Across projects, an open session already knows its runs. A cold store
 * needs only the matching starts, their titles, the rows that determine
 * each run's current status and the messages each has yet to read.
 */
import { Context, Effect, Layer, Option, RcMap, Schema } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/workspaceRoots';
import { Database, ProjectDatabases } from '@shared/session/database';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  continuesAt,
  isHeld,
  requireRun,
  runStatusKey,
  type ProjectRun,
  ProjectRunQuerySchema,
  type ProjectRunQuery,
} from '@shared/session/sessionView';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { meansAbsent } from '@utils/files/fsEntryExists';

import { databaseLayer } from './databaseLayer';
import { projectStores } from './projectDatabase';
import { requiredRead } from './sessionViewLayer';
import { listSessions } from './sessionLayer';

const CHANNEL = 'sessionView';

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
  for (const { workspace, machine, storage } of yield* projectStores(
    storageRoot,
  )) {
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
                yield* Layer.build(databaseLayer('existing', storage)),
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
          // No store is there: its directory is gone, or it never had one.
          Effect.catchIf(
            (error) => meansAbsent(error.cause),
            () => Effect.void,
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
      const due = continuesAt(run);
      runs.push({
        workspace,
        ...(machine !== undefined && { machine }),
        historyId: view.historyId,
        createdAt: run.createdAt,
        runId: id,
        label: run.title,
        statusKey: runStatusKey(run),
        launchedAt: run.launchedAt,
        live,
        ...(due !== undefined && { continuesAt: due }),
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
