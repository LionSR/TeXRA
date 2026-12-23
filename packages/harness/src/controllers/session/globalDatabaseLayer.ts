/**
 * The global storage root's store: current values and the CLI input history,
 * and no event rows, so it needs no tool table, row reader or projection.
 * Unlike a project store it is shared: every TeXRA process on the machine
 * opens it, so a write can meet another process's lock (retried), another
 * process's write is found by polling, and another process can be a newer
 * build (its open checks the store's stamp).
 */
import { join } from 'node:path';
import * as Reactivity from 'effect/reactivity/Reactivity';
import { Effect, Layer, Schedule, Schema, Stream } from 'effect';
import {
  DatabaseOpenFailed,
  GlobalDatabase,
  INPUT_HISTORY_LIMIT,
  InputHistoryRecordSchema,
} from '@shared/session/database';
import { StoreDriver } from '@shared/session/storeDriver';
import { AppNamespace } from '@utils/system/appNamespace';
import { changeRead, currentValues } from './currentValues';
import { mapDatabaseFailure, storeConnection } from './storeConnection';
import { applySchema, GLOBAL_SCHEMA, storeFileName } from './storeSchema';

/** Append an entry unless it repeats the latest; a row back when it did. */
const APPEND_HISTORY = `INSERT INTO input_history (at, value)
  SELECT ?1, ?2
  WHERE ?2 IS NOT (SELECT value FROM input_history ORDER BY id DESC LIMIT 1)
  RETURNING id`;
const TRIM_HISTORY = `DELETE FROM input_history WHERE id NOT IN
  (SELECT id FROM input_history ORDER BY id DESC LIMIT ?)`;

const decodeHistoryRecord = Schema.decodeUnknownSync(InputHistoryRecordSchema);

/**
 * The process's handle on the global storage root: one connection and, where
 * another process can write, one poll for its writes, for every application
 * record of that root, closed with the entry's runtime. Building it creates the
 * store and the poll fiber; an entry that must create none passes a refusing
 * layer.
 */
export const globalDatabaseLayer = (
  storage: string,
): Layer.Layer<
  GlobalDatabase,
  DatabaseOpenFailed,
  StoreDriver | AppNamespace
> =>
  Layer.effect(
    GlobalDatabase,
    Effect.gen(function* () {
      const name = storeFileName(yield* AppNamespace, 'global');
      const path = join(storage, name);
      const openFailed = (cause: unknown) =>
        new DatabaseOpenFailed({ path, cause });
      const opened = yield* (yield* StoreDriver)
        .open(
          { kind: 'global', directory: storage, name, create: true },
          applySchema(path, GLOBAL_SCHEMA),
        )
        .pipe(mapDatabaseFailure(openFailed));
      const { movedAside, foreignWrites } = opened;
      const store = storeConnection(opened, path);
      const { exec, execOne, query, transact } = store;
      const changes = yield* Reactivity.Reactivity;
      // The database says only that another process wrote to it. Check all
      // watched keys on that database, also if the poll fails.
      if (foreignWrites !== null)
        yield* Effect.forkScoped(
          Stream.fromEffectSchedule(
            changeRead(
              query(foreignWrites),
              'The global store change poll failed',
            ),
            Schedule.spaced('250 millis'),
          ).pipe(
            Stream.changes,
            Stream.runForEach(() => changes.invalidate([path])),
          ),
        );
      return {
        movedAside,
        values: yield* currentValues(store),
        inputHistory: {
          read: query(
            exec('SELECT at, value FROM input_history ORDER BY id').pipe(
              Effect.map((rows) => rows.map((row) => decodeHistoryRecord(row))),
            ),
          ),
          append: ({ at, value }) =>
            transact(
              Effect.gen(function* () {
                if ((yield* execOne(APPEND_HISTORY, [at, value])) !== undefined)
                  yield* exec(TRIM_HISTORY, [INPUT_HISTORY_LIMIT]);
              }),
            ),
        },
      };
    }),
  ).pipe(Layer.provide(Reactivity.layer));
