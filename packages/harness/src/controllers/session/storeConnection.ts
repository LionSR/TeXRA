/**
 * One store's connection: its statements and its transactions, built once by
 * the layer that opened the store ({@link openStore}) and handed whole to
 * everything that runs on it (the current values, the row reader, the
 * projections).
 *
 * Stores differ here in one fact, which their driver states: whether another
 * process can write (`foreignWrites`). Where one can, as to a global store in
 * a file, a read or a transaction that meets its lock is run again. A
 * project's store has one holder and meets none.
 */
import { join } from 'node:path';
import { Effect, Schedule, Scheduler } from 'effect';
import { isSqlError, type SqlError } from 'effect/sql/SqlError';
import { cappedBackoff } from '@utils/core/backoffSchedule';
import { AppNamespace } from '@utils/system/appNamespace';
import {
  DatabaseAggregateClosed,
  DatabaseOpenFailed,
  DatabaseReadFailed,
  DatabaseWriteFailed,
} from '@shared/session/database';
import {
  isBusy,
  type OpenedStore,
  StoreDriver,
  type StoreLocation,
  type StoreSql,
} from '@shared/session/storeDriver';
import type { SqlRow } from './rowCodec';
import {
  applySchema,
  GLOBAL_SCHEMA,
  PROJECT_SCHEMA,
  storeFileName,
} from './storeSchema';

/** A busy read's or transaction's retry: from 5 ms, doubling and jittered,
 *  each sleep at most 250 ms, for at most 5 s. The fiber yields between
 *  attempts, so a lock another process holds never freezes the host thread. */
const BUSY_RETRY = cappedBackoff(
  Schedule.exponential('5 millis').pipe(Schedule.jittered),
  '250 millis',
).pipe(Schedule.upTo({ duration: '5 seconds' }));

/** Interruption stays; a failure, or SQLite's error raised as a defect (a
 *  ROLLBACK or RELEASE that failed in a transaction's cleanup), becomes
 *  `failed`'s. Any other defect dies: a store's own protocol rejections are
 *  a caller's defect, never a disk failure. */
export function mapDatabaseFailure<E>(failed: (cause: unknown) => E) {
  return <A, EOp, R>(
    operation: Effect.Effect<A, EOp, R>,
  ): Effect.Effect<A, E, R> =>
    operation.pipe(
      Effect.catchDefect((defect) =>
        isSqlError(defect) ? Effect.fail(defect) : Effect.die(defect),
      ),
      Effect.mapError(failed),
    );
}

export interface StoreConnection {
  /** The store's path, as its failures name it. */
  readonly path: string;
  /** One statement's rows, untyped until the caller parses them. */
  readonly exec: (
    statement: string,
    params?: readonly unknown[],
  ) => Effect.Effect<readonly SqlRow[], SqlError>;
  /** The first row a statement returns, if any. */
  readonly execOne: (
    statement: string,
    params?: readonly unknown[],
  ) => Effect.Effect<SqlRow | undefined, SqlError>;
  /**
   * One transaction, its failures as they are. It runs in the driver's own
   * transaction, which holds the write lock from its first statement and
   * gives a failed commit back typed; inside another it is a nested one,
   * which a failure undoes alone.
   *
   * The driver is synchronous and a body awaits nothing, so the only way
   * another fiber could run between BEGIN and COMMIT is the scheduler
   * taking the fiber off after its step budget. With that off, a
   * transaction is one uninterrupted turn: transactions on this connection
   * run in the order they are called, and none waits for another. One that
   * meets another process's lock runs again whole.
   */
  readonly own: <A, E>(
    body: Effect.Effect<A, E>,
  ) => Effect.Effect<A, E | SqlError>;
  /** A transaction whose every failure is `failed`'s. */
  readonly transaction: <A, E, EBody>(
    body: Effect.Effect<A, EBody>,
    failed: (cause: unknown) => E,
  ) => Effect.Effect<A, E>;
  /** A write inside the caller's transaction. A closed-aggregate rejection
   *  the body raised leaves as itself; any other failure is the write's. */
  readonly write: <A, E>(
    body: Effect.Effect<A, E>,
  ) => Effect.Effect<
    A,
    Extract<E, DatabaseAggregateClosed> | DatabaseWriteFailed
  >;
  /** A {@link write} in a transaction of its own. */
  readonly transact: StoreConnection['write'];
  /** A read outside a transaction; its failure is the read's. */
  readonly query: <A, E>(
    read: Effect.Effect<A, E>,
  ) => Effect.Effect<A, DatabaseReadFailed>;
  /** A read of several statements, as one snapshot. */
  readonly snapshot: <A, E>(
    read: Effect.Effect<A, E>,
  ) => Effect.Effect<A, DatabaseReadFailed>;
  readonly writeFailed: (cause: unknown) => DatabaseWriteFailed;
  readonly afterCommit: StoreSql['afterCommit'];
}

/** The connection over an opened store, which its failures name `path`. */
export function storeConnection(
  { sql, foreignWrites }: Pick<OpenedStore, 'sql' | 'foreignWrites'>,
  path: string,
): StoreConnection {
  const readFailed = (cause: unknown) =>
    new DatabaseReadFailed({ path, cause });
  const writeFailed = (cause: unknown) =>
    new DatabaseWriteFailed({ path, cause });
  const exec: StoreConnection['exec'] = (statement, params) =>
    sql.unsafe<Record<string, unknown>>(statement, params);
  const retryBusy = <A, E>(effect: Effect.Effect<A, E>) =>
    foreignWrites !== null
      ? Effect.retry(effect, { schedule: BUSY_RETRY, while: isBusy })
      : effect;
  const own: StoreConnection['own'] = (body) =>
    retryBusy(
      Effect.provideService(
        sql.withTransaction(body),
        Scheduler.PreventSchedulerYield,
        true,
      ),
    );
  const transaction: StoreConnection['transaction'] = (body, failed) =>
    own(body).pipe(mapDatabaseFailure(failed));
  const write: StoreConnection['write'] = <A, E>(body: Effect.Effect<A, E>) =>
    body.pipe(
      mapDatabaseFailure((cause) =>
        cause instanceof DatabaseAggregateClosed
          ? // cast: only a body raises it, so it is one of its errors.
            (cause as Extract<E, DatabaseAggregateClosed>)
          : writeFailed(cause),
      ),
    );
  return {
    path,
    exec,
    execOne: (statement, params) =>
      exec(statement, params).pipe(Effect.map((rows) => rows.at(0))),
    own,
    transaction,
    write,
    transact: (body) => write(own(body)),
    query: (read) => retryBusy(read).pipe(mapDatabaseFailure(readFailed)),
    snapshot: (read) => transaction(read, readFailed),
    writeFailed,
    afterCommit: sql.afterCommit,
  };
}

/** A store to open: one of `kind` under `directory`, created there unless
 *  `create` is false, or a project's store in memory. */
type StoreAt = Omit<StoreLocation, 'name'> | 'memory';

/**
 * Open the store `at` names, at its kind's schema, for the caller's scope:
 * its file is named by its kind under its directory, and its failures name
 * that path. A failed open is `DatabaseOpenFailed`, marked `held` when
 * another holder has the store, in the driver's words.
 */
export const openStore = Effect.fnUntraced(function* (at: StoreAt) {
  const kind = at === 'memory' ? 'project' : at.kind;
  const name = storeFileName(yield* AppNamespace, kind);
  const path = at === 'memory' ? ':memory:' : join(at.directory, name);
  const openFailed = (cause: unknown): DatabaseOpenFailed =>
    new DatabaseOpenFailed({
      path,
      cause,
      // Another holder's lock is its use of the store, not a fault.
      ...(isBusy(cause) && { held: true }),
    });
  const opened = yield* (yield* StoreDriver)
    .open(
      at === 'memory' ? at : { ...at, name },
      applySchema(path, kind === 'project' ? PROJECT_SCHEMA : GLOBAL_SCHEMA),
    )
    .pipe(mapDatabaseFailure(openFailed));
  const { movedAside, reclaim, foreignWrites } = opened;
  return {
    store: storeConnection(opened, path),
    movedAside,
    reclaim,
    foreignWrites,
    openFailed,
  };
});
