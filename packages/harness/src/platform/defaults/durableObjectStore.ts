/**
 * Stores kept in a Cloudflare Durable Object's SQLite database.
 *
 * The object is the lock: the platform runs one instance of it, so nothing
 * else can hold or write its store. It has one database, which holds the
 * application's state and one project's history side by side (the two schemas
 * share only `current_value`, whose families differ), and no database in
 * memory.
 */
import * as SqliteClient from '@effect/sql-sqlite-do/SqliteClient';
import { type Context, Effect, Exit, Layer, PlatformError } from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';
import { classifySqliteError, SqlError } from 'effect/sql/SqlError';

import {
  type OpenedStore,
  StoreCheckFailed,
  StoreDriver,
  type StoreSql,
} from '@shared/session/storeDriver';

/** The part of a Durable Object's `ctx.storage` the store uses: any
 *  SQLite-backed object's. */
export interface DurableObjectStorage {
  readonly sql: {
    readonly exec: (
      query: string,
      // oxlint-disable-next-line typescript/no-explicit-any -- the platform's own signature; `unknown` would refuse its narrower one
      ...bindings: any[]
    ) => unknown;
  };
  readonly transactionSync: <T>(closure: () => T) => T;
}

/** Thrown inside `transactionSync`, which rolls back on a throw alone. */
const ROLL_BACK = new Error('The transaction was rolled back.');

/**
 * Transactions through `transactionSync`, the one form the platform gives that
 * ends in the turn it began: it refuses `BEGIN` and `SAVEPOINT`, and the
 * `storage.transaction` Effect's client uses is asynchronous. A body that
 * suspends is a defect, and rolls back.
 */
function transactions(
  storage: DurableObjectStorage,
): Pick<StoreSql, 'withTransaction' | 'afterCommit'> {
  // What to run once the outermost open transaction commits, by the level
  // that registered it; a level that rolls back drops its own.
  let level: Effect.Effect<void>[] | null = null;
  return {
    afterCommit: (effect) =>
      Effect.contextWith((context: Context.Context<never>) => {
        const run = Effect.provideContext(effect, context as never);
        return Effect.suspend(() => {
          if (level === null) return run;
          level.push(run);
          return Effect.void;
        });
      }),
    withTransaction: <R, E, A>(body: Effect.Effect<A, E, R>) =>
      Effect.contextWith((context: Context.Context<R>) =>
        Effect.suspend((): Effect.Effect<A, E | SqlError> => {
          const outer = level;
          const own: Effect.Effect<void>[] = [];
          level = own;
          let exit: Exit.Exit<A, E> | undefined;
          try {
            storage.transactionSync(() => {
              exit = Effect.runSyncExitWith(context)(body);
              if (Exit.isFailure(exit)) throw ROLL_BACK;
            });
          } catch (cause) {
            if (cause !== ROLL_BACK || exit === undefined)
              return Effect.fail(
                new SqlError({
                  reason: classifySqliteError(cause, {
                    message: 'Failed transaction',
                    operation: 'transaction',
                  }),
                }),
              );
            return exit;
          } finally {
            level = outer;
          }
          if (exit === undefined)
            return Effect.die(new Error('transactionSync ran no transaction.'));
          if (outer !== null) {
            outer.push(...own);
            return exit;
          }
          return Effect.andThen(Effect.all(own, { discard: true }), exit);
        }),
      ),
  };
}

/** The stores the object holds, one of each kind, by the directory each was
 *  opened under, and their schema stamps: a file keeps its stamp in
 *  `user_version`, which the platform refuses. */
const STORES = `CREATE TABLE IF NOT EXISTS store (
    kind      TEXT PRIMARY KEY,
    directory TEXT NOT NULL,
    version   INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`;

/**
 * The driver over one object's `ctx.storage`, which `nodePlatform` takes as
 * its `store`. Give the harness an object of its own: its tables have plain
 * names (`event`, `store`), and the platform refuses a value over 2 MB.
 */
export const durableObjectStore = (
  storage: DurableObjectStorage,
): Layer.Layer<StoreDriver> =>
  Layer.effect(
    StoreDriver,
    Effect.gen(function* () {
      const client = yield* SqliteClient.make({
        // cast: the platform's own type is a package this one does not
        // depend on; the client calls `exec` alone.
        db: storage.sql as never,
      });
      const sql: StoreSql = {
        unsafe: client.unsafe,
        ...transactions(storage),
      };
      return {
        open: Effect.fnUntraced(function* (location, prepare) {
          if (location === 'memory')
            return yield* new StoreCheckFailed({
              message:
                'A Durable Object has no store in memory: open the session with `persistent: true`.',
            });
          const { kind, directory, create } = location;
          yield* sql.unsafe(STORES);
          const stored = sql
            .unsafe<{ directory: string; version: number }>(
              'SELECT directory, version FROM store WHERE kind = ?',
              [kind],
            )
            .pipe(Effect.map(([row]) => row));
          const found = yield* stored;
          if (found === undefined && !create)
            return yield* PlatformError.systemError({
              _tag: 'NotFound',
              module: 'StoreDriver',
              method: 'open',
              pathOrDescriptor: directory,
            });
          if (found !== undefined && found.directory !== directory)
            return yield* new StoreCheckFailed({
              message: `This Durable Object holds the ${kind} store of ${found.directory}, not of ${directory}: give each an object of its own.`,
            });
          yield* prepare({
            sql,
            stamp: Effect.map(stored, (row) => row?.version ?? 0),
            setStamp: (version) =>
              sql.unsafe(
                `INSERT INTO store (kind, directory, version) VALUES (?, ?, ?)
                 ON CONFLICT(kind) DO UPDATE SET version = excluded.version`,
                [kind, directory, version],
              ),
          });
          return {
            sql,
            movedAside: null,
            reclaim: Effect.void,
            foreignWrites: null,
          } satisfies OpenedStore;
        }),
      };
    }),
  ).pipe(Layer.provide(Reactivity.layer));
