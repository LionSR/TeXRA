/** One persistent connection per project root, shared by its scoped
 *  borrowers, and the record of which root each store serves. */
import * as path from 'node:path';

import { Context, Effect, Layer, RcMap, Result, Schema } from 'effect';

import { logFailure } from '@logger/effectLog';

import { resolveWorkspaceStoragePath } from '@platform/defaults/workspaceStorage';
import { GlobalValues } from '@platform/processRuntime';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { Database, ProjectDatabases } from '@shared/session/database';
import type { ValueFamily } from '@shared/session/valueFamily';

import { databaseLayer } from './databaseLayer';

/** No idle retention or explicit invalidation: the session graph borrows its
 *  store until its scope unwinds, and a listing read meanwhile
 *  (`projectRuns`) shares the open connection. */
export const projectDatabaseLayer = Layer.effect(
  ProjectDatabases,
  RcMap.make({
    lookup: (storage: string) =>
      Layer.build(databaseLayer('persistent', storage)).pipe(
        Effect.map((context) => Context.get(context, Database)),
      ),
  }),
);

const WorkspaceStoreSchema = Schema.Struct({
  root: Schema.NonEmptyString,
  /** The root is on another machine (`OpenOptions.machine`), so its absence
   *  here says nothing. */
  elsewhere: Schema.optional(Schema.Literal(true)),
});

/**
 * The global root's record of a workspace store, keyed by its storage
 * directory id: the root it serves, so a storage prune can tell a store
 * whose root is gone, and a listing finds every project.
 */
const WORKSPACE_STORES: ValueFamily<typeof WorkspaceStoreSchema.Type> =
  Object.freeze({ name: 'workspace-store', schema: WorkspaceStoreSchema });

/**
 * Record in the global root which workspace the store a session opened
 * serves. An unchanged record is not rewritten (`values.modify`). One that
 * cannot be written is logged at warn and the session still opens: a prune
 * lists only a store whose recorded root is gone, so it never offers a store
 * that has no record.
 */
export const recordProjectStore = Effect.fn('recordProjectStore')(function* (
  { storage, workspace }: Pick<WorkspaceRoots, 'storage' | 'workspace'>,
  elsewhere: boolean,
) {
  if (workspace === undefined) return;
  const id = path.basename(storage);
  yield* (yield* GlobalValues)
    .modify(WORKSPACE_STORES, [id], () =>
      Result.succeed([
        undefined,
        { [id]: { root: workspace, ...(elsewhere && { elsewhere }) } },
      ] as const),
    )
    .pipe(
      Effect.catch(
        logFailure(
          'sessionDatabase',
          `Could not record that ${storage} serves ${workspace}; a listing across projects leaves it out, and a storage prune will not offer to delete the store once that folder is gone.`,
        ),
      ),
    );
});

/** The project stores under `storageRoot`: each `workspace-store` record,
 *  written as a project's session opened its store
 *  ({@link recordProjectStore}), keyed by its storage directory's name
 *  beside the store of no workspace. */
export const projectStores = Effect.fn('projectStores')(function* (
  storageRoot: string,
) {
  const stores = path.dirname(
    resolveWorkspaceStoragePath(storageRoot, undefined),
  );
  return (yield* (yield* GlobalValues).list(WORKSPACE_STORES)).map(
    ({ key, value }) => ({
      workspace: value.root,
      elsewhere: value.elsewhere === true,
      storage: path.join(stores, key),
    }),
  );
});
