/** The process's application state in its global database, read from SQLite
 *  on every operation. */
import { Effect, Layer, Result, Schema } from 'effect';

import {
  AppState,
  type AppStateStore,
  StateReadFailed,
  StateWriteFailed,
} from '@shared/config/settings';
import type { SettingsCatalog } from '@shared/state/stateSettings';
import {
  DatabaseWriteFailed,
  GlobalDatabase,
  type CurrentValues,
} from '@shared/session/database';
import type { ValueFamily, ValuesChange } from '@shared/session/valueFamily';
import { toErrorMessage } from '@utils/errors/errorMessage';

/** Application state, keyed by the catalog's stored key
 *  (`<namespace>.<key>`). The store hands its callers' values on as they come
 *  (`unknown`): the write encodes each with this schema, which fails one that
 *  is not JSON. */
const APP_STATE: ValueFamily<unknown> = Object.freeze({
  name: 'app-state',
  schema: Schema.Json,
});

/** The {@link AppState} store over `values`, the global root's at `storage`,
 *  which neither opens nor closes them. */
function appStateStoreFromDatabase(
  storage: string,
  values: CurrentValues,
  catalog: SettingsCatalog,
): AppStateStore {
  const refused = (key: string, cause: unknown) =>
    new StateWriteFailed({
      message: `The application state at ${storage} refused the write of "${key}": ${toErrorMessage(cause)}`,
      cause,
    });
  const modify = <K extends string, A, E>(
    keys: readonly K[],
    change: ValuesChange<K, unknown, A, E>,
  ): Effect.Effect<A, E | StateWriteFailed> =>
    values
      .modify(APP_STATE, keys.map(catalog.storedKey), (current) =>
        Result.map(
          change(
            // cast: one entry for each of `keys`.
            Object.fromEntries(
              keys.map((key) => [key, current[catalog.storedKey(key)]]),
            ) as Readonly<Record<K, unknown>>,
          ),
          (result): readonly [A] | readonly [A, Record<string, unknown>] =>
            result.length === 1
              ? result
              : [
                  result[0],
                  Object.fromEntries(
                    keys.map((key) => [catalog.storedKey(key), result[1][key]]),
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
    changes: (keys) => values.changes(APP_STATE, keys.map(catalog.storedKey)),
    get: (key) =>
      values.get(APP_STATE, catalog.storedKey(key)).pipe(
        Effect.mapError(
          (cause) =>
            new StateReadFailed({
              message: `The application state at ${storage} could not read "${key}": ${toErrorMessage(cause)}`,
              cause,
            }),
        ),
      ),
    update: (key, value) =>
      modify([key], () => Result.succeed([undefined, { [key]: value }])),
    modify,
  };
}

/** The process's application state, in the global root's current values at
 *  `globalStorage` under the catalog's stored keys: what every process
 *  keeps. */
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
