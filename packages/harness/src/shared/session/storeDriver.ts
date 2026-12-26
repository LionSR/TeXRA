/**
 * What a runtime supplies so the harness can keep its stores there: a
 * connection to SQLite, and the few things about a store that depend on where
 * it is kept (its schema stamp, who else may hold it, a damaged one, the space
 * a deletion freed). The tables, statements and transactions over that
 * connection are the harness's own and the same everywhere.
 *
 * A driver is synchronous. A commit and the publication of its rows are one
 * turn (`SessionEvents`), so a statement finishes in the call that runs it and
 * a transaction whose body awaits nothing finishes in the turn that began it.
 * A database reached over a network or through a worker cannot be a driver.
 *
 * A driver enforces foreign keys: a deletion reaches its rows by their
 * cascades. No schema defers a constraint to the commit, because a Durable
 * Object answers one that fails there by resetting itself, not with an error.
 */
import { Context, type Effect, Schema, type Scope } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import { isSqlError, type SqlError } from 'effect/sql/SqlError';
import type { SqlClient } from 'effect/sql/SqlClient';

/** The part of Effect's SQL client the stores run on. `withTransaction`
 *  nests, and takes the write lock before its body's first statement. A
 *  callback of `afterCommit` that fails is logged: the transaction it follows
 *  is committed, and the next callback still runs. */
export type StoreSql = Pick<
  SqlClient,
  'unsafe' | 'withTransaction' | 'afterCommit'
>;

/** The store cannot be worked with: a setting SQLite did not apply, another
 *  build's schema, a value that no longer matches its schema, a blob that is
 *  missing or damaged, or a location the driver has no store for. The store's
 *  caller wraps it as the open or read that failed. */
export class StoreCheckFailed extends Schema.TaggedError<StoreCheckFailed>()(
  'StoreCheckFailed',
  { message: Schema.String },
) {}

/** Another connection holds the store's lock (`SQLITE_BUSY`,
 *  `SQLITE_LOCKED`). */
export const isBusy = (error: unknown): boolean =>
  isSqlError(error) && error.reason._tag === 'LockTimeoutError';

/** A store by name. A driver over files joins `directory` and `name`. */
export interface StoreLocation {
  /** A project's store has one holder, this process, from its open to its
   *  close; the global store is open in every process of the application. */
  readonly kind: 'project' | 'global';
  readonly directory: string;
  readonly name: string;
  /** Whether this open may create the store. One that may not fails with
   *  `NotFound` where there is none, and leaves a damaged one as it is. */
  readonly create: boolean;
}

/** A connected store before its schema is checked. */
export interface StoreClient {
  readonly sql: StoreSql;
  /** The version of the schema the store holds; 0 when it holds none. */
  readonly stamp: Effect.Effect<number, SqlError>;
  readonly setStamp: (version: number) => Effect.Effect<void, SqlError>;
}

/** A store open for the scope it was opened in. */
export interface OpenedStore {
  readonly sql: StoreSql;
  /** Where this open moved a store that SQLite reports damaged or not a
   *  database, whole and never read again, before it started a new one;
   *  null when it moved none. */
  readonly movedAside: string | null;
  /** Give back the space a deletion freed. */
  readonly reclaim: Effect.Effect<void, SqlError>;
  /** A value that differs once another process has written to the store, or
   *  null where no other process can. */
  readonly foreignWrites: Effect.Effect<unknown, SqlError> | null;
}

/** Where this process keeps its stores. */
export class StoreDriver extends Context.Service<
  StoreDriver,
  {
    /**
     * Open the store at `location`, or a new one in memory that ends with the
     * scope, and bring it to its schema with `prepare`. A store another
     * process holds fails as {@link isBusy}, and so does a project's store
     * already open in this one; the failure's message is what a person is
     * told, so it says who holds the store. A driver may keep both kinds in one database:
     * the only table their schemas share is `current_value`, with different
     * keys in each.
     */
    readonly open: <E>(
      location: StoreLocation | 'memory',
      prepare: (client: StoreClient) => Effect.Effect<void, E>,
    ) => Effect.Effect<
      OpenedStore,
      E | SqlError | PlatformError | StoreCheckFailed,
      Scope.Scope
    >;
  }
>()('@texra-ai/worldline/session/StoreDriver') {}
