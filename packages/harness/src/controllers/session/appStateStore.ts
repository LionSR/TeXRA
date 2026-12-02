/** The process's stores over its databases (`GlobalValues`, `StateStores`,
 *  the global `AppState`), read from SQLite on every operation. */
import * as path from 'node:path';

import { Effect, Layer, RcMap, Result, Schema } from 'effect';

import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { logFailure } from '@logger/effectLog';
import { GlobalValues, StateStores } from '@platform/processRuntime';
import { AppState, type AppStateStore } from '@platform/interfaces';
import { StateReadFailed, StateWriteFailed } from '@shared/config/settings';
import type { SettingsCatalog } from '@shared/state/stateSettings';
import {
  DatabaseWriteFailed,
  GlobalDatabase,
  ProjectDatabases,
  type CurrentValues,
} from '@shared/session/database';
import type { ValueFamily, ValuesChange } from '@shared/session/valueFamily';
import { normalizeFilePath } from '@utils/core/pathBasics';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { gitDirAndTopLevel } from '@utils/system/git';

/** The process's settings store, keyed by the setting key. A settings
 *  store hands its callers' values on as they come (`unknown`): the write
 *  encodes each with this schema, which fails one that is not JSON. */
export const APP_STATE: ValueFamily<unknown> = Object.freeze({
  name: 'app-state',
  schema: Schema.Json,
});

/** The settings every checkout of one repository shares, keyed by the
 *  repository root and the setting key. */
export const REPO_STATE: ValueFamily<unknown> = Object.freeze({
  name: 'repo-state',
  schema: Schema.Json,
});

/**
 * The global root's record of a workspace store, keyed by its storage
 * directory id: the root it serves, so a storage prune can tell a store
 * whose root is gone.
 */
export const WORKSPACE_STORES: ValueFamily<{ readonly root: string }> =
  Object.freeze({
    name: 'workspace-store',
    schema: Schema.Struct({ root: Schema.NonEmptyString }),
  });

/**
 * A settings store over one family of a root's current values, captured from
 * an owned handle; the store neither opens nor closes it. `app-state` is
 * keyed by the catalog's stored key (`<namespace>.<key>`); `repo-state` by
 * the repository root and that key, so every checkout of one repository
 * reads one value.
 */
function appStateStoreFromDatabase(
  storage: string,
  values: CurrentValues,
  catalog: SettingsCatalog,
  repoRoot?: string,
): AppStateStore {
  const family = repoRoot === undefined ? APP_STATE : REPO_STATE;
  const rowKey = (key: string) =>
    repoRoot === undefined
      ? catalog.storedKey(key)
      : JSON.stringify([repoRoot, catalog.storedKey(key)]);
  const refused = (key: string, cause: unknown) =>
    new StateWriteFailed({
      key,
      message: `The settings store at ${storage} refused the write of "${key}": ${toErrorMessage(cause)}`,
      cause,
    });
  const modify = <K extends string, A, E>(
    keys: readonly K[],
    change: ValuesChange<K, unknown, A, E>,
  ): Effect.Effect<A, E | StateWriteFailed> =>
    values
      .modify(family, keys.map(rowKey), (current) =>
        Result.map(
          change(
            // cast: one entry for each of `keys`.
            Object.fromEntries(
              keys.map((key) => [key, current[rowKey(key)]]),
            ) as Readonly<Record<K, unknown>>,
          ),
          (result): readonly [A] | readonly [A, Record<string, unknown>] =>
            result.length === 1
              ? result
              : [
                  result[0],
                  Object.fromEntries(
                    keys.map((key) => [rowKey(key), result[1][key]]),
                  ),
                ],
        ),
      )
      .pipe(
        // A value that is not JSON fails the write's own encode, by name.
        Effect.mapError((error) =>
          error instanceof DatabaseWriteFailed
            ? refused(keys.join(', '), error)
            : error,
        ),
      );
  return {
    changes: (keys) => values.changes(family, keys.map(rowKey)),
    get: (key) =>
      values.get(family, rowKey(key)).pipe(
        Effect.mapError(
          (cause) =>
            new StateReadFailed({
              key,
              message: `The settings store at ${storage} could not read "${key}": ${toErrorMessage(cause)}`,
              cause,
            }),
        ),
      ),
    update: (key, value) =>
      modify([key], () => Result.succeed([undefined, { [key]: value }])),
    modify,
  };
}

/**
 * Retain the project's persistent database for the caller's project scope,
 * and record in the global root which workspace root the store serves
 * (`workspace-store`, keyed by the storage directory id): a storage prune
 * finds a store whose root is
 * gone by it. An unchanged record is not rewritten (`values.modify`). One
 * that cannot be read or written is logged at warn and the project still
 * opens: the prune then never lists the store as an orphan.
 */
const openProjectStateStore = Effect.fn('appStateStore.openProjectStateStore')(
  function* (
    projects: ProjectDatabases['Service'],
    values: CurrentValues,
    catalog: SettingsCatalog,
    storage: string,
    workspaceRoot: string | undefined,
  ) {
    const database = yield* RcMap.get(projects, storage);
    if (workspaceRoot !== undefined) {
      const id = path.basename(storage);
      yield* values
        .modify(WORKSPACE_STORES, [id], () =>
          Result.succeed([
            undefined,
            { [id]: { root: workspaceRoot } },
          ] as const),
        )
        .pipe(
          Effect.catch(
            logFailure(
              'sessionDatabase',
              `Could not record that ${storage} serves ${workspaceRoot}; a storage prune will not know that store's project, so it will not offer to delete the store once that folder is gone.`,
            ),
          ),
        );
    }
    return appStateStoreFromDatabase(storage, database.values, catalog);
  },
);

/**
 * The repository settings of `workspaceRoot` (the `repoState` slot), keyed by
 * the repository every checkout shares: a linked worktree (git dir
 * `<dir>/worktrees/<name>`) by the checkout holding `<dir>` when that is
 * `.git`, else by `<dir>` (a bare repository, a submodule's `.git/modules/…`);
 * any other checkout by its own top level, so two submodules never share a
 * key; a folder outside a repository by itself; no folder by the storage
 * root. A git failure other than "not a repository" is logged at warn and the
 * folder keys by itself, so host startup never aborts on it.
 */
const openRepoStateStore = Effect.fn('appStateStore.openRepoStateStore')(
  function* (
    values: CurrentValues,
    catalog: SettingsCatalog,
    storage: string,
    workspaceRoot: string | undefined,
  ) {
    const store = (repoRoot: string) =>
      appStateStoreFromDatabase(
        storage,
        values,
        catalog,
        normalizeFilePath(repoRoot),
      );
    if (workspaceRoot === undefined) return store(storage);
    const dirs = yield* gitDirAndTopLevel(workspaceRoot);
    if (dirs === null) return store(workspaceRoot);
    const worktreesDir = path.dirname(path.normalize(dirs.gitDir));
    const worktreesParent = path.dirname(worktreesDir);
    if (path.basename(worktreesDir) !== 'worktrees') {
      return store(path.normalize(dirs.topLevel));
    }
    return store(
      path.basename(worktreesParent) === '.git'
        ? path.dirname(worktreesParent)
        : worktreesParent,
    );
  },
);

/** `GlobalValues` over the process's global database. */
const globalValuesLayer = Layer.effect(
  GlobalValues,
  Effect.map(GlobalDatabase, (database) => database.values),
);

/** `GlobalValues` and `StateStores`, over the process's databases. */
export const processStoresLayer = (
  catalog: SettingsCatalog,
): Layer.Layer<
  GlobalValues | StateStores,
  never,
  GlobalDatabase | ProjectDatabases | ChildProcessSpawner
> =>
  Layer.mergeAll(
    globalValuesLayer,
    Layer.effect(
      StateStores,
      Effect.gen(function* () {
        const projects = yield* ProjectDatabases;
        const { values } = yield* GlobalDatabase;
        const spawner = yield* ChildProcessSpawner;
        return {
          project: (storage, root) =>
            openProjectStateStore(projects, values, catalog, storage, root),
          repo: (storage, root) =>
            openRepoStateStore(values, catalog, storage, root).pipe(
              Effect.provideService(ChildProcessSpawner, spawner),
            ),
        };
      }),
    ),
  );

/** The process's application state, in the global root's current values at
 *  `globalStorage` under the catalog's stored keys: what every host keeps. */
export const globalAppStateLayer = (
  globalStorage: string,
  catalog: SettingsCatalog,
): Layer.Layer<AppState, never, GlobalDatabase> =>
  Layer.effect(
    AppState,
    Effect.map(GlobalDatabase, (database) =>
      appStateStoreFromDatabase(globalStorage, database.values, catalog),
    ),
  );
