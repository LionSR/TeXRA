/** One persistent connection per project root, shared by its scoped
 *  borrowers, the record of which root each store serves, and storage
 *  maintenance over the project stores under a storage root. */
import * as path from 'node:path';
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient';
import * as Reactivity from 'effect/reactivity/Reactivity';

import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Number as Num,
  Option,
  RcMap,
  Result,
  Schema,
} from 'effect';

import { logFailure } from '@logger/effectLog';

import {
  resolveGlobalStoragePath,
  resolveWorkspaceStoragePath,
} from '@platform/defaults/workspaceStorage';
import { GlobalValues } from '@platform/processRuntime';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { Database, ProjectDatabases } from '@shared/session/database';
import type { ValueFamily } from '@shared/session/valueFamily';
import { pathExists } from '@utils/files/fsEntryExists';
import { AppNamespace } from '@utils/system/appNamespace';

import { databaseLayer } from './databaseLayer';
import { asideCopies, isBusy, isDamaged } from './storeAside';
import { storeFileName } from './storeSchema';

/** What is at a store's path, asked without creating it: no file
 *  (`absent`), a file another process holds open (its exclusive lock is
 *  refused: `open`), one that is no SQLite store at all (NOTADB, CORRUPT:
 *  `unreadable`), or a store nobody holds (`free`). */
const probeStore = Effect.fn('probeStore')(function* (
  fs: FileSystem.FileSystem,
  filename: string,
) {
  if (!(yield* pathExists(fs, filename))) return 'absent' as const;
  return yield* Effect.scoped(
    Effect.flatMap(
      SqliteClient.make({ filename, disableWAL: true, busyTimeout: 0 }),
      (sql) =>
        Effect.andThen(
          sql.unsafe('PRAGMA locking_mode = EXCLUSIVE'),
          sql.unsafe('BEGIN EXCLUSIVE'),
        ),
    ),
  ).pipe(
    Effect.as('free' as const),
    Effect.catchIf(isBusy, () => Effect.succeed('open' as const)),
    Effect.catchCause((cause) =>
      isDamaged(cause)
        ? Effect.succeed('unreadable' as const)
        : Effect.failCause(cause),
    ),
    Effect.provide(Reactivity.layer),
  );
});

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

/**
 * The global root's record of a workspace store, keyed by its storage
 * directory id: the root it serves, so a storage prune can tell a store
 * whose root is gone, and a listing finds every project.
 */
const WORKSPACE_STORES: ValueFamily<{ readonly root: string }> = Object.freeze({
  name: 'workspace-store',
  schema: Schema.Struct({ root: Schema.NonEmptyString }),
});

/**
 * Record in the global root which workspace the store a session opened
 * serves. An unchanged record is not rewritten (`values.modify`). One that
 * cannot be written is logged at warn and the session still opens: a prune
 * lists only a store whose recorded root is gone, so it never offers a store
 * that has no record.
 */
export const recordProjectStore = Effect.fn('recordProjectStore')(function* ({
  storage,
  workspace,
}: Pick<WorkspaceRoots, 'storage' | 'workspace'>) {
  if (workspace === undefined) return;
  const id = path.basename(storage);
  yield* (yield* GlobalValues)
    .modify(WORKSPACE_STORES, [id], () =>
      Result.succeed([undefined, { [id]: { root: workspace } }] as const),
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

/**
 * What storage maintenance found under a storage root: the workspace stores
 * whose `workspace-store` record names a root that is gone, and the copies
 * a store open moved aside (a damaged file's, `.corrupt-`) beside the stores
 * that remain. The store of no workspace has no root and is never an orphan.
 * Nothing goes without the caller's word: an unmounted drive looks exactly
 * like a deleted root.
 */
export interface StorageInventory {
  readonly orphans: readonly {
    readonly directory: string;
    readonly bytes: number;
    readonly why: string;
  }[];
  readonly asides: readonly { readonly path: string; readonly bytes: number }[];
  /** The directories that could not be read, and why. */
  readonly skipped: readonly {
    readonly path: string;
    readonly message: string;
  }[];
}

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
      storage: path.join(stores, key),
    }),
  );
});

/** The orphaned stores and aside copies under `storageRoot`. */
export const readStorageInventory = Effect.fn('readStorageInventory')(
  function* (storageRoot: string) {
    const fs = yield* FileSystem.FileSystem;
    const namespace = yield* AppNamespace;
    const roots = new Map(
      (yield* projectStores(storageRoot)).map(
        ({ workspace, storage }) =>
          [path.basename(storage), workspace] as const,
      ),
    );
    const none = resolveWorkspaceStoragePath(storageRoot, undefined);
    const global = resolveGlobalStoragePath(storageRoot);
    const ids = (yield* pathExists(fs, path.dirname(none)))
      ? yield* fs.readDirectory(path.dirname(none))
      : [];
    const orphans: StorageInventory['orphans'][number][] = [];
    const asides: StorageInventory['asides'][number][] = [];
    const skipped: StorageInventory['skipped'][number][] = [];
    for (const directory of [
      ...((yield* pathExists(fs, global)) ? [global] : []),
      ...ids.toSorted().map((id) => path.join(path.dirname(none), id)),
    ]) {
      yield* Effect.gen(function* () {
        if ((yield* fs.stat(directory)).type !== 'Directory') return;
        const id = path.basename(directory);
        const root =
          directory === global || id === path.basename(none)
            ? undefined
            : roots.get(id);
        const database = path.join(
          directory,
          storeFileName(namespace, directory === global ? 'global' : 'project'),
        );
        if (root === undefined || (yield* pathExists(fs, root))) {
          asides.push(...(yield* asideCopies(database)));
          return;
        }
        const sizes = yield* Effect.forEach(
          yield* fs.readDirectory(directory, { recursive: true }),
          (name) =>
            Effect.map(fs.stat(path.join(directory, name)), (info) =>
              info.type === 'File' ? Number(info.size) : 0,
            ),
          { concurrency: 8 },
        );
        const bytes = Num.sumAll(sizes);
        // A store whose database is not SQLite is still an orphan.
        const unreadable = (yield* probeStore(fs, database)) === 'unreadable';
        const why = `${root} no longer exists`;
        orphans.push({
          directory,
          bytes,
          why: unreadable ? `${why}; unreadable (not a SQLite store)` : why,
        });
      }).pipe(
        Effect.catch((error: Error) =>
          Effect.sync(() => {
            skipped.push({ path: directory, message: error.message });
          }),
        ),
      );
    }
    const inventory: StorageInventory = { orphans, asides, skipped };
    return inventory;
  },
);

/**
 * Delete what an inventory of `storageRoot` listed, each item on its own.
 * Only an item a fresh read of the inventory still lists is touched: a path
 * that is no longer an orphan or an aside copy under `storageRoot` (its root
 * came back, a drive was remounted, or it was never listed there) is
 * reported and left in place. An orphan store another process has open is
 * kept, and a failed deletion is reported while the rest still go. Each
 * item's outcome, in listing order.
 */
export const deleteStorageInventory = Effect.fn('deleteStorageInventory')(
  function* (
    storageRoot: string,
    inventory: Pick<StorageInventory, 'orphans' | 'asides'>,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const namespace = yield* AppNamespace;
    const fresh = yield* readStorageInventory(storageRoot);
    const listed = new Set([
      ...fresh.orphans.map(({ directory }) => directory),
      ...fresh.asides.map(({ path: aside }) => aside),
    ]);
    // One listed item's outcome: removed, kept because an orphan store is open
    // in another process, or failed (with why). The union is written out so a
    // deletion failure and an item no longer listed are one `failed` case, not
    // two identical ones, on the public result.
    const remove = (
      target: string,
      store: boolean,
    ): Effect.Effect<
      | { path: string; outcome: 'deleted' }
      | { path: string; outcome: 'kept' }
      | { path: string; outcome: 'failed'; message: string }
    > =>
      Effect.gen(function* () {
        if (!listed.has(target))
          return {
            path: target,
            outcome: 'failed' as const,
            message: `no longer listed in the inventory of ${storageRoot}; left in place`,
          };
        if (store) {
          // Removing an orphan removes its entire directory. An older host may
          // still hold its project database under the fixed pre-v1 filename,
          // independent of the current global store's naming convention.
          const open = yield* Effect.findFirst(
            [storeFileName(namespace, 'project'), `${namespace}.db`],
            Effect.fnUntraced(function* (file) {
              return (
                (yield* probeStore(fs, path.join(target, file))) === 'open'
              );
            }),
          );
          if (Option.isSome(open))
            return { path: target, outcome: 'kept' as const };
        }
        yield* fs.remove(target, { recursive: store, force: !store });
        return { path: target, outcome: 'deleted' as const };
      }).pipe(
        Effect.catch((error: Error) =>
          Effect.succeed({
            path: target,
            outcome: 'failed' as const,
            message: error.message,
          }),
        ),
      );
    return yield* Effect.all(
      [
        ...inventory.orphans.map(({ directory }) => remove(directory, true)),
        ...inventory.asides.map(({ path: aside }) => remove(aside, false)),
      ],
      { concurrency: 8 },
    );
  },
);
