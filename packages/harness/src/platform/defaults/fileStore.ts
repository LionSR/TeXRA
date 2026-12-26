/**
 * Stores kept as SQLite files: {@link fileStore} makes the {@link StoreDriver}
 * of a runtime from its SQLite client, and this module owns everything true of
 * the file: the settings a connection applies, the lock a project's store is
 * held under and the question whether one is held ({@link probeFile}), the
 * pages given back after a deletion, and the damaged file an open moves aside
 * (`.corrupt-<stamp>`), kept until a storage prune deletes it.
 */
import { basename, dirname, join } from 'node:path';
import {
  type Cause,
  Clock,
  Context,
  type Duration,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Predicate,
  Schedule,
  Scope,
} from 'effect';
import * as Reactivity from 'effect/reactivity/Reactivity';
import type { SqlClient } from 'effect/sql/SqlClient';
import { isSqlError, LockTimeoutError, SqlError } from 'effect/sql/SqlError';

import { withLogChannel } from '@logger/effectLog';
import {
  isBusy,
  type OpenedStore,
  StoreCheckFailed,
  type StoreClient,
  StoreDriver,
  type StoreLocation,
  type StoreSql,
} from '@shared/session/storeDriver';
import { causeChain } from '@utils/errors/errorMessage';
import { pathExists } from '@utils/files/fsEntryExists';

/** Open one connection: Effect's client for the runtime's SQLite. It sets
 *  `busy_timeout`, then WAL unless told not to, and begins a transaction with
 *  `BEGIN IMMEDIATE`. */
type Connect = (options: {
  readonly filename: string;
  readonly disableWAL: boolean;
  readonly busyTimeout: Duration.Input;
}) => Effect.Effect<SqlClient, SqlError, Scope.Scope | Reactivity.Reactivity>;

/** The filename SQLite opens as a store held in memory, not in a file: it
 *  journals in memory, is never vacuumed and is never moved aside. */
const IN_MEMORY = ':memory:';

/** The two files SQLite keeps beside a store's in WAL mode, then the store's
 *  own: the order they move aside in, as SQLite discards a WAL it finds
 *  without its database. */
const FILE_SUFFIXES = Object.freeze(['-wal', '-shm', ''] as const);

/** The suffix of a damaged store an open moved aside, and of its WAL or
 *  shared-memory file. */
const ASIDE = /^\.corrupt-\d+(?:-wal|-shm)?$/;

/** The aside copies beside the store at `filename`, with their sizes. */
export const asideCopies = Effect.fnUntraced(function* (filename: string) {
  const fs = yield* FileSystem.FileSystem;
  const names = (yield* fs.readDirectory(dirname(filename))).filter(
    (name) =>
      name.startsWith(basename(filename)) &&
      ASIDE.test(name.slice(basename(filename).length)),
  );
  return yield* Effect.forEach(
    names,
    (name) => {
      const path = join(dirname(filename), name);
      return Effect.map(fs.stat(path), (info) => ({
        path,
        bytes: Number(info.size),
      }));
    },
    { concurrency: 'unbounded' },
  );
});

/** Whether a failed open is SQLite reporting the file damaged or foreign:
 *  `SQLITE_CORRUPT` (11) or `SQLITE_NOTADB` (26), as a driver defect or in a
 *  classified failure's cause chain. Node names the code `errcode`, Bun
 *  `errno`. */
function isDamaged(cause: Cause.Cause<unknown>): boolean {
  return cause.reasons.some((reason) => {
    if (reason._tag === 'Interrupt') return false;
    return causeChain(
      reason._tag === 'Fail' ? reason.error : reason.defect,
    ).some((error) =>
      (['errcode', 'errno'] as const).some(
        (key) =>
          Predicate.hasProperty(error, key) &&
          Predicate.isNumber(error[key]) &&
          // A negative errno is the operating system's.
          error[key] > 0 &&
          [11, 26].includes(error[key] & 0xff),
      ),
    );
  });
}

const run = (sql: StoreSql, statement: string) => sql.unsafe(statement, []);

const pragmaValue = (sql: StoreSql, pragma: string) =>
  sql
    .unsafe<Record<string, unknown>>(`PRAGMA ${pragma}`, [])
    .pipe(Effect.map((rows) => rows[0]?.[pragma]));

const verifyPragma = Effect.fnUntraced(function* (
  sql: StoreSql,
  pragma: string,
  expected: string | number,
) {
  const value = yield* pragmaValue(sql, pragma);
  if (value !== expected)
    return yield* new StoreCheckFailed({
      message: `PRAGMA ${pragma} is ${String(value)}, not ${expected}`,
    });
});

/** Give an empty file its `auto_vacuum` setting, which is fixed when the
 *  first page is written. Enabling WAL already wrote it, so one `VACUUM` of
 *  the empty file applies the setting. */
const incrementalVacuum = Effect.fnUntraced(function* (sql: StoreSql) {
  yield* run(sql, 'PRAGMA auto_vacuum = INCREMENTAL');
  if ((yield* pragmaValue(sql, 'auto_vacuum')) !== 2) yield* run(sql, 'VACUUM');
});

/**
 * Settings, then the schema, on an open connection.
 *
 * The client sets `busy_timeout` before enabling WAL, and that order is
 * load-bearing: `journal_mode = WAL` takes an exclusive lock, and at zero a
 * second process opening the same file lost appends to `SQLITE_BUSY`. Once the
 * store is ready the timeout drops to a 25 ms slice, and the global store,
 * the one store other processes write, retries a busy transaction on its own
 * fiber schedule instead of freezing the host thread in SQLite.
 * `synchronous = NORMAL` is the WAL-safe setting: `FULL` cost 1.4x to 1.8x,
 * and `kill -9` mid-transaction lost nothing at `NORMAL`.
 */
const configure = Effect.fnUntraced(function* <E>(
  sql: StoreSql,
  persistent: boolean,
  prepare: (client: StoreClient) => Effect.Effect<void, E>,
) {
  yield* run(sql, 'PRAGMA foreign_keys = ON');
  yield* run(sql, 'PRAGMA synchronous = NORMAL');
  yield* verifyPragma(sql, 'journal_mode', persistent ? 'wal' : 'memory');
  yield* verifyPragma(sql, 'foreign_keys', 1);
  const stamp = pragmaValue(sql, 'user_version').pipe(Effect.map(Number));
  if (persistent && (yield* stamp) === 0) yield* incrementalVacuum(sql);
  yield* prepare({
    sql,
    stamp,
    setStamp: (version) => run(sql, `PRAGMA user_version = ${version}`),
  });
  if (persistent) yield* run(sql, 'PRAGMA journal_size_limit = 1048576');
  yield* run(sql, 'PRAGMA busy_timeout = 25');
});

/** Pages one reclaim step frees at most: a few milliseconds of the lock. */
const RECLAIM_PAGES = 256;

/**
 * Give the pages a collection freed back to the filesystem, once it commits,
 * in autocommit steps of `incremental_vacuum(N)`, so another fiber's write on
 * this connection waits on one step, never the whole reclaim. A driver that
 * steps a statement to its end frees N pages a step, one that steps it once
 * frees one; either way the steps run until the freelist is empty or stops
 * shrinking.
 */
const reclaim = Effect.fnUntraced(function* (sql: StoreSql) {
  const free = pragmaValue(sql, 'freelist_count').pipe(Effect.map(Number));
  for (let left = yield* free; left > 0;) {
    yield* run(sql, `PRAGMA incremental_vacuum(${RECLAIM_PAGES})`);
    const now = yield* free;
    if (now >= left) return;
    left = now;
  }
});

/** What is at a store's path, asked without creating it: no file
 *  (`absent`), a file another process holds open (its exclusive lock is
 *  refused: `open`), one that is no SQLite store at all (NOTADB, CORRUPT:
 *  `unreadable`), or a store nobody holds (`free`). */
export const probeFile = Effect.fn('probeFile')(function* (
  connect: Connect,
  filename: string,
) {
  const fs = yield* FileSystem.FileSystem;
  if (!(yield* pathExists(fs, filename))) return 'absent' as const;
  return yield* Effect.scoped(
    Effect.flatMap(
      connect({ filename, disableWAL: true, busyTimeout: 0 }),
      (sql) =>
        Effect.andThen(
          run(sql, 'PRAGMA locking_mode = EXCLUSIVE'),
          run(sql, 'BEGIN EXCLUSIVE'),
        ),
    ),
  ).pipe(
    Effect.as('free' as const),
    Effect.catchIf(isBusy, () => Effect.succeed('open' as const)),
    Effect.catchCause((cause) =>
      isDamaged(cause)
        ? Effect.succeed('unreadable' as const)
        : Effect.failCause(cause),
    ),
    Effect.provide(Reactivity.layer),
  );
});

/** Why a project's store did not open: another connection holds its lock,
 *  which only a process that has the project open keeps. */
export const STORE_HELD_MESSAGE =
  'Another process already has this project open; close it there first.';

/** A project's store refused as busy, said as who holds it. SQLite's own
 *  words (`database is locked`) add nothing a person can act on. */
const heldElsewhere = (error: SqlError): SqlError =>
  isBusy(error)
    ? new SqlError({
        reason: new LockTimeoutError({
          message: STORE_HELD_MESSAGE,
          operation: 'open',
          cause: undefined,
        }),
      })
    : error;

/** How long an open waits out another process's read of the same store: one
 *  that lists a project's runs holds its store for that read. */
const READER_WAIT = Schedule.spaced('50 millis').pipe(
  Schedule.upTo({ duration: '1 second' }),
);

/**
 * Open the file and bring it to its schema. A file SQLite reports damaged or
 * not a database at open is closed, moved aside with its WAL and shared-memory
 * files to `<file>.corrupt-<stamp>`, and a fresh store opens in its place.
 * Mid-session corruption fails its read instead: a file another connection may
 * hold is never moved while open.
 */
const openFile = Effect.fnUntraced(function* <E, R>(
  connect: Effect.Effect<SqlClient, SqlError, R | Scope.Scope>,
  prepare: (client: StoreClient) => Effect.Effect<void, E>,
  /** `path` as the caller names the store, `filename` as SQLite opens it. */
  store: {
    readonly path: string;
    readonly filename: string;
    readonly create: boolean;
  },
) {
  const { path, filename, create } = store;
  const fs = yield* FileSystem.FileSystem;
  const outer = yield* Effect.scope;
  // The first open in a scope of its own, which a failed open closes: the
  // file is moved only while no connection of this process holds it.
  const scope = yield* Scope.fork(outer, 'sequential');
  const first = yield* connect.pipe(
    Effect.tap((sql) => configure(sql, true, prepare)),
    Scope.provide(scope),
    Effect.onError(() => Scope.close(scope, Exit.void)),
    Effect.exit,
  );
  if (Exit.isSuccess(first)) return { sql: first.value, movedAside: null };
  if (!create || !isDamaged(first.cause))
    return yield* Effect.failCause(first.cause);
  const aside = `${filename}.corrupt-${yield* Clock.currentTimeMillis}`;
  // One step, so an interrupt neither splits the files between two copies nor
  // leaves the move unsaid. The closed open took its WAL into the database,
  // unless another process has the store open too.
  yield* Effect.gen(function* () {
    for (const suffix of FILE_SUFFIXES) {
      if (yield* pathExists(fs, `${filename}${suffix}`))
        yield* fs.rename(`${filename}${suffix}`, `${aside}${suffix}`);
    }
    yield* Effect.logWarning(
      `Session store ${path} is damaged; it was moved to ${aside} and a fresh store opens in its place.`,
    ).pipe(withLogChannel('sessionDatabase'));
  }).pipe(Effect.uninterruptible);
  const sql = yield* connect;
  yield* configure(sql, true, prepare);
  return { sql, movedAside: aside };
});

/** The driver of a runtime whose SQLite opens files, from its client. */
export const fileStore = (
  connect: Connect,
): Layer.Layer<StoreDriver, never, FileSystem.FileSystem> =>
  Layer.effect(
    StoreDriver,
    Effect.gen(function* () {
      const services = Context.pick(
        FileSystem.FileSystem,
        Reactivity.Reactivity,
      )(yield* Effect.context<FileSystem.FileSystem | Reactivity.Reactivity>());
      const fs = Context.get(services, FileSystem.FileSystem);
      const open = Effect.fnUntraced(function* <E>(
        location: StoreLocation | 'memory',
        prepare: (client: StoreClient) => Effect.Effect<void, E>,
      ) {
        if (location === 'memory') {
          const sql = yield* connect({
            filename: IN_MEMORY,
            disableWAL: true,
            busyTimeout: 0,
          });
          yield* configure(sql, false, prepare);
          return {
            sql,
            movedAside: null,
            reclaim: Effect.void,
            foreignWrites: null,
          } satisfies OpenedStore;
        }
        const { kind, directory, name, create } = location;
        // SQLite makes only the file, so the directory is made first; the
        // file is opened by the directory's real path.
        if (create) yield* fs.makeDirectory(directory, { recursive: true });
        const filename = join(yield* fs.realPath(directory), name);
        // No store there is this failure, not SQLite's `SQLITE_CANTOPEN`,
        // which also names a file it may not open.
        if (!create) yield* fs.stat(filename);
        const waitForReader = <A, E2, R>(step: Effect.Effect<A, E2, R>) =>
          kind === 'project' && create
            ? Effect.retry(step, { schedule: READER_WAIT, while: isBusy })
            : step;
        const { sql, movedAside } = yield* openFile(
          connect({
            filename: create
              ? filename
              : `file:${filename.replaceAll(/[%?#]/g, encodeURIComponent)}?mode=rw`,
            disableWAL: false,
            // A project's store has one holder, so a lock another process
            // holds refuses the open instead of waiting out the timeout. The
            // global store waits while its file is prepared.
            busyTimeout: kind === 'project' ? 0 : '5 seconds',
          }),
          prepare,
          { path: join(directory, name), filename, create },
        ).pipe(waitForReader);
        if (kind === 'project')
          // Taken once and kept for the connection's life: in exclusive mode
          // SQLite releases no lock at a commit, so no other process reads or
          // writes the store until it closes.
          yield* Effect.all([
            run(sql, 'PRAGMA locking_mode = EXCLUSIVE'),
            run(sql, 'BEGIN IMMEDIATE'),
            run(sql, 'COMMIT'),
          ]).pipe(waitForReader);
        return {
          sql,
          movedAside,
          reclaim: reclaim(sql),
          // Only a different connection can change data_version.
          foreignWrites:
            kind === 'project' ? null : pragmaValue(sql, 'data_version'),
        } satisfies OpenedStore;
      });
      return {
        open: (location, prepare) =>
          open(location, prepare).pipe(
            Effect.mapError((error) =>
              location !== 'memory' &&
              location.kind === 'project' &&
              isSqlError(error)
                ? heldElsewhere(error)
                : error,
            ),
            Effect.provideContext(services),
          ),
      };
    }),
  ).pipe(Layer.provide(Reactivity.layer));
