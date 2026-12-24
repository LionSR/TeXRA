/**
 * The families of a root's `current_value` table: application state, not
 * history. One row per family and key, replaced in place by each write and
 * kept outside the event tables, so an event-format bump never clears it.
 *
 * Every owner declares its family beside the code that reads and writes it:
 * the harness's settings stores theirs in `controllers/session/appStateStore.ts`,
 * a plugin, a host or the app its own. A family names the schema its value
 * decodes with at the database boundary; a row that no longer decodes fails
 * a read of its key and is left out of a list.
 */
import type { Result, Schema } from 'effect';

/**
 * One family of current values: its stored name and the schema its value
 * decodes with. A change that answers `undefined` deletes the row.
 */
export interface ValueFamily<T> {
  readonly name: string;
  readonly schema: Schema.Codec<T, unknown>;
}

/**
 * The change a read-modify-write applies to the values of its keys: it sees
 * the stored ones and answers with its result and the next value of every
 * key, with its result alone to write nothing, or refuses with its own error
 * and nothing is written.
 */
export type ValuesChange<K extends string, V, A, E> = (
  current: Readonly<Record<K, V>>,
) => Result.Result<readonly [A] | readonly [A, Readonly<Record<K, V>>], E>;
