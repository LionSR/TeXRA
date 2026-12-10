/**
 * The tool switch record: the plugin ids the user holds off, in the
 * process's global state (`AppState`), with its read, its first-install seed
 * and its toggle.
 */
import { Effect, Result, Schema } from 'effect';

import { Settings, StateReadFailed } from '@shared/config/settings';
import type { StateStore, StateValueInvalid } from '@shared/config/settings';
import type { StateKey } from '@shared/state/stateSettings';

/** The tool switch record's key; its value is the list of plugin ids held off. */
export const DISABLED_TOOLS_KEY = Object.freeze({
  key: 'tools.disabled',
  schema: Schema.Array(Schema.String),
} as const satisfies StateKey<readonly string[]>);

/** A record that is not a list of ids fails every use as a failed read,
 *  never "nothing off", which would switch every opt-in plugin on. */
const unreadable = (invalid: StateValueInvalid) =>
  new StateReadFailed({
    key: invalid.key,
    message: invalid.message,
    cause: invalid,
  });

/** The plugin ids the user switched off in `store`'s record; none while it
 *  is absent. */
export function readDisabledTools(store: StateStore) {
  return Settings.stored(store, DISABLED_TOOLS_KEY).pipe(
    Effect.mapError((error) =>
      error._tag === 'StateValueInvalid' ? unreadable(error) : error,
    ),
    Effect.map((ids): ReadonlySet<string> => new Set(ids)),
  );
}

/**
 * Write `ids` as the record only while it is absent, answering whether it
 * wrote. The record is its own fresh-install signal: a present one (an empty
 * list included) holds the user's choices, which a re-seed would undo. The
 * read and the write are one `modify`, so a switch another process records
 * between them is kept.
 */
export function seedDisabledTools(store: StateStore, ids: readonly string[]) {
  return Settings.modifyState(store, DISABLED_TOOLS_KEY, (stored) =>
    Result.map(Result.mapError(stored, unreadable), (recorded) =>
      recorded === undefined ? ([true, ids] as const) : ([false] as const),
    ),
  );
}

/** Switch plugin `id` on or off in `store`'s record. */
export function setToolEnabled(
  store: StateStore,
  id: string,
  enabled: boolean,
) {
  return Settings.modifyState(store, DISABLED_TOOLS_KEY, (stored) =>
    Result.map(Result.mapError(stored, unreadable), (current) => {
      const disabled = new Set(current);
      if (enabled) disabled.delete(id);
      else disabled.add(id);
      return [undefined, [...disabled]] as const;
    }),
  );
}
