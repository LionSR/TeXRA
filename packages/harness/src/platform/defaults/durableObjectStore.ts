/**
 * Stores kept in a Cloudflare Durable Object's SQLite database.
 *
 * The platform runs one instance of an object, so no other process can hold or
 * write its stores; within the instance, each store has one holder at a time
 * (`HOLDERS`). The object has one database, which holds the application's
 * state and one project's history side by side (the two schemas share only
 * `current_value`, whose families differ), and no database in memory.
 */
import * as SqliteClient from '@effect/sql-sqlite-do/SqliteClient';
import {
  Cause,
  type Context,
  Effect,
  Exit,
  Layer,
  PlatformError,
} from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';
import {
  classifySqliteError,
  LockTimeoutError,
  SqlError,
} from 'effect/sql/SqlError';

import {
  type OpenedStore,
  StoreCheckFailed,
  StoreDriver,
  type StoreLocation,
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

/** Takes a failed body's exit out of `transactionSync`, which rolls back on a
 *  throw alone. */
class RolledBack<A, E> extends Error {
  readonly exit: Exit.Exit<A, E>;
  constructor(exit: Exit.Exit<A, E>) {
    super('The transaction was rolled back.');
    this.exit = exit;
  }
}

/** What `body` came to in the call that ran it. One that suspends is a
 *  defect, and is interrupted there: resumed later, its statements would each
 *  commit on their own, outside the transaction that was rolled back. */
const runInTurn = <A, E, R>(
  context: Context.Context<R>,
  body: Effect.Effect<A, E, R>,
): Exit.Exit<A, E> => {
  const exit = Effect.runSyncExitWith(context)(body);
  if (Exit.isFailure(exit))
    for (const reason of exit.cause.reasons)
      if (Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect))
        reason.defect.fiber.interruptUnsafe();
  return exit;
};

/** A callback of `afterCommit` cannot fail the transaction it follows, which
 *  is committed, or keep the next one from running. */
const runAfterCommit = (effect: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.ignoreCause(effect, {
    log: 'Unhandled',
    message: 'A callback of afterCommit failed',
  });

/**
 * Transactions through `transactionSync`, the one form the platform gives that
 * ends in the turn it began: it refuses `BEGIN` and `SAVEPOINT`, and the
 * `storage.transaction` Effect's client uses is asynchronous. As with that
 * client, an interruption cannot come between a commit and what `afterCommit`
 * registered for it.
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
          if (level === null) return runAfterCommit(run);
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
          let committed: Exit.Exit<A, E>;
          try {
            committed = storage.transactionSync(() => {
              const exit = runInTurn(context, body);
              if (Exit.isFailure(exit)) throw new RolledBack(exit);
              return exit;
            });
          } catch (thrown) {
            if (thrown instanceof RolledBack) return thrown.exit;
            return Effect.fail(
              new SqlError({
                reason: classifySqliteError(thrown, {
                  message: 'Failed transaction',
                  operation: 'transaction',
                }),
              }),
            );
          } finally {
            level = outer;
          }
          if (outer === null)
            return Effect.andThen(
              Effect.forEach(own, runAfterCommit, { discard: true }),
              committed,
            );
          outer.push(...own);
          return committed;
        }),
      ).pipe(Effect.uninterruptible),
  };
}

/**
 * The kinds of store open on each object's storage. A project's store open
 * twice would have two writers, each taking the other's live runs for
 * interrupted ones, and the application's would not see the other's writes.
 * SQLite's lock says so between the connections of a file; an object has one
 * connection. An evicted object leaves nothing here: its next instance has a
 * storage of its own.
 */
const HOLDERS = new WeakMap<DurableObjectStorage, Set<StoreLocation['kind']>>();

/** Hold the store of `kind` until the scope closes; busy while it is held. */
const hold = (storage: DurableObjectStorage, kind: StoreLocation['kind']) =>
  Effect.acquireRelease(
    Effect.suspend(() => {
      const held = HOLDERS.get(storage) ?? new Set();
      if (held.has(kind))
        return Effect.fail(
          new SqlError({
            reason: new LockTimeoutError({
              message: `This Durable Object already has its ${kind} store open`,
              operation: 'open',
              cause: new Error(
                'Build one `Sessions.layer` for the object and run every request on it.',
              ),
            }),
          }),
        );
      HOLDERS.set(storage, held.add(kind));
      return Effect.succeed(held);
    }),
    (held) => Effect.sync(() => held.delete(kind)),
  );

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
 * names (`event`, `store`), and the platform refuses a value over 8 MB.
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
          yield* hold(storage, kind);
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
