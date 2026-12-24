/**
 * A root's current values: application state, not history, and the one
 * writer of `current_value`. Each family's row is replaced in place in one
 * `BEGIN IMMEDIATE`, and decodes with its family's
 * schema where it is read; one that no longer decodes fails a read of its
 * key, and a list goes on without it.
 * Local writes notify readers of the affected keys after commit. On a
 * change by another process, SQLite identifies only the database.
 */
import {
  Clock,
  Effect,
  Result,
  Schedule,
  Schema,
  Stream,
  RcMap,
  type Scope,
} from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';
import { logFailure } from '@logger/effectLog';
import { cappedBackoff } from '@utils/core/backoffSchedule';
import type { CurrentValues } from '@shared/session/database';
import type { ValueFamily, ValuesChange } from '@shared/session/valueFamily';
import type { SqlRow } from './rowCodec';
import { StoreCheckFailed } from '@shared/session/storeDriver';
import type { StoreConnection } from './storeConnection';

/** Replace one current value in place. */
const UPSERT_VALUE = `
INSERT INTO current_value (family, key, value, at) VALUES (?, ?, ?, ?)
ON CONFLICT(family, key) DO UPDATE SET
  value = excluded.value, at = excluded.at
`;

/** Keep a row at every requested position, including missing keys. */
const SELECT_REQUESTED = `SELECT stored.key, stored.value
  FROM json_each(?) AS requested
  LEFT JOIN current_value AS stored ON stored.family = ? AND stored.key = requested.value
  ORDER BY requested.key`;

/** The keys' rows in key order as one JSON text: equal exactly when no
 *  value changed. */
const SNAPSHOT = `SELECT json_group_array(json_array(key, value) ORDER BY key)
    AS snapshot
  FROM current_value
  WHERE family = ? AND key IN (SELECT value FROM json_each(?))`;

/** Use the same UTF-8 strings SQLite would see as individual bound keys. */
const requestedKeys = (keys: readonly string[]) =>
  JSON.stringify(keys.map((key) => key.toWellFormed()));

/** A failed change read's backoff: 250 ms doubling, at most 30 s, eight
 *  times, so it ends after about a minute. */
const READ_RETRIES = 8;
const READ_RETRY = cappedBackoff(
  Schedule.exponential('250 millis'),
  '30 seconds',
).pipe(Schedule.upTo({ times: READ_RETRIES }));

/**
 * A read that tells whether something changed (this module's feed, and the
 * global store's poll for another process's commit), as a value to compare
 * with the read before it. One that fails is logged and read again on
 * {@link READ_RETRY}. When the retries end it answers a value equal to no
 * other: the change it could not rule out is reported, and the reader's
 * own read of the store then succeeds or fails where that reader handles
 * it. So a change is never missed and the wait for one always ends.
 */
export const changeRead = <E>(
  read: Effect.Effect<unknown, E>,
  failed: string,
): Effect.Effect<unknown> => {
  const retrying = logFailure('sessionDatabase', `${failed}; retrying.`);
  return read.pipe(
    Effect.retry(READ_RETRY.pipe(Schedule.tap(({ input }) => retrying(input)))),
    Effect.catch((error) =>
      logFailure(
        'sessionDatabase',
        `${failed} after ${READ_RETRIES} retries; reporting a change.`,
      )(error).pipe(Effect.as(Symbol('unread'))),
    ),
  );
};

const decodeString = Schema.decodeUnknownSync(Schema.String);
const decodeJson = Schema.decodeUnknownResult(
  Schema.fromJsonString(Schema.Unknown),
);

/** One current value, decoded by its family's schema; one that no longer
 *  decodes fails the read naming itself, as a failure the read's caller
 *  types, never a defect. */
function decodeValue<T>(
  family: ValueFamily<T>,
  row: SqlRow,
): Effect.Effect<T, StoreCheckFailed> {
  // Effect keeps a schema's compiled parser with the schema. Wrapping the
  // family's in a new `fromJsonString` here would compile it on every read.
  const parsed = Result.flatMap(
    decodeJson(row.value),
    Schema.decodeUnknownResult(family.schema),
  );
  return Result.isSuccess(parsed)
    ? Effect.succeed(parsed.success)
    : Effect.fail(
        new StoreCheckFailed({
          message: `Stored ${family.name} value ${String(row.key)} does not match its schema: ${parsed.failure.message}`,
        }),
      );
}

/** A next value as the JSON text its row stores. This is the one check of
 *  a written value: one its family's schema does not encode fails the
 *  write naming itself, and nothing of the write is stored. */
const encodeValue = <T>(family: ValueFamily<T>, key: string, value: T) =>
  Schema.encodeEffect(Schema.fromJsonString(family.schema))(value).pipe(
    Effect.mapError(
      (issue) =>
        new StoreCheckFailed({
          message: `The ${family.name} value ${key} does not match its schema: ${issue.message}`,
        }),
    ),
  );

export const currentValues = Effect.fnUntraced(function* ({
  path,
  exec,
  execOne,
  transact,
  query,
  afterCommit,
}: StoreConnection): Effect.fn.Return<
  CurrentValues,
  never,
  Reactivity.Reactivity | Scope.Scope
> {
  const changes = yield* Reactivity.Reactivity;
  const rowKey = (family: string, key: string) => [
    path,
    family,
    key.toWellFormed(),
  ];
  // Every project watches the same model and onboarding settings. Take one
  // snapshot per set of keys while anyone is watching. Only the signal is
  // broadcast, so a busy window never queues old copies of the settings.
  const readers = yield* RcMap.make({
    lookup: ([family, keys]: readonly [string, readonly string[]]) => {
      const read = changeRead(
        execOne(SNAPSHOT, [family, requestedKeys(keys)]).pipe(
          Effect.map((row) => row?.snapshot),
        ),
        `Could not read whether ${keys.join(', ')} changed`,
      );
      return changes
        .stream([path, ...keys.map((key) => rowKey(family, key))], read)
        .pipe(
          Stream.changes,
          Stream.as(undefined),
          Stream.broadcast({ capacity: 'unbounded', replay: 1 }),
        );
    },
  });
  const valueRow = (family: string, key: string) =>
    execOne(
      'SELECT key, value FROM current_value WHERE family = ? AND key = ?',
      [family, key],
    );
  return {
    get: (family, key) =>
      query(
        valueRow(family.name, key).pipe(
          Effect.flatMap((row) =>
            row === undefined ? Effect.undefined : decodeValue(family, row),
          ),
        ),
      ),
    modify: <T, K extends string, A, E>(
      family: ValueFamily<T>,
      keys: readonly K[],
      change: ValuesChange<K, T | undefined, A, E>,
    ) =>
      transact(
        Effect.gen(function* () {
          const rows = yield* exec(SELECT_REQUESTED, [
            requestedKeys(keys),
            family.name,
          ]);
          const current: Partial<Record<K, T>> = {};
          for (const [position, key] of keys.entries()) {
            const row = rows[position];
            if (row?.key != null)
              current[key] = yield* decodeValue(family, row);
          }
          // cast: every key with a row was set above; the others read absent.
          const result = change(current as Readonly<Record<K, T | undefined>>);
          if (Result.isFailure(result) || result.success.length === 1)
            return result;
          const next = result.success[1];
          const changed: string[][] = [];
          for (const [position, key] of keys.entries()) {
            const row = rows[position];
            const nextValue = next[key];
            if (nextValue === undefined) {
              if (row?.key == null) continue;
              yield* exec(
                'DELETE FROM current_value WHERE family = ? AND key = ?',
                [family.name, key],
              );
            } else {
              const value = yield* encodeValue(family, key, nextValue);
              if (row?.value === value) continue;
              yield* exec(UPSERT_VALUE, [
                family.name,
                key,
                value,
                yield* Clock.currentTimeMillis,
              ]);
            }
            changed.push(rowKey(family.name, key));
          }
          if (changed.length) yield* afterCommit(changes.invalidate(changed));
          return result;
        }),
      ).pipe(
        Effect.flatMap(Effect.fromResult),
        Effect.map(([value]) => value),
      ),
    list: (family) =>
      query(
        exec(
          'SELECT key, value FROM current_value WHERE family = ? ORDER BY at DESC',
          [family.name],
        ).pipe(
          Effect.flatMap((rows) =>
            Effect.forEach(rows, (row) =>
              decodeValue(family, row).pipe(
                Effect.map((value) => [{ key: decodeString(row.key), value }]),
                Effect.catch((error) =>
                  logFailure(
                    'sessionDatabase',
                    'Left a value out of a list',
                  )(error).pipe(Effect.as([])),
                ),
              ),
            ),
          ),
          Effect.map((entries) => entries.flat()),
        ),
      ),
    changes: (family, keys) =>
      Stream.unwrap(
        RcMap.get(readers, [family.name, [...new Set(keys)].sort()]),
      ),
  };
});
