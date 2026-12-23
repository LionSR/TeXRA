/**
 * What Worldline relies on from a `StoreDriver`, as a program: give it yours,
 * and it fails with the first thing that does not hold. `15-store-drivers.ts`
 * runs it on Node and Bun, and `16-durable-object.ts` in a Durable Object.
 */
import { Effect, PlatformError, References, Result } from 'effect';
import { isSqlError } from 'effect/sql/SqlError';
import {
  StoreDriver,
  type StoreClient,
  type StoreLocation,
} from '@texra-ai/worldline';

/** Fail the check `what` unless it holds. */
export const holds = (what: string, ok: boolean): Effect.Effect<void> =>
  ok ? Effect.void : Effect.die(new Error(`The driver does not hold: ${what}`));

/** One table and its stamp, created once. */
const prepareTable = (table: string) =>
  Effect.fnUntraced(function* (client: StoreClient) {
    if ((yield* client.stamp) === 7) return;
    yield* client.sql.unsafe(
      `CREATE TABLE ${table} (id INTEGER PRIMARY KEY, name TEXT NOT NULL, data BLOB) STRICT`,
    );
    yield* client.setStamp(7);
  });
export const prepareItems = prepareTable('item');
/** A table of its own: a driver may keep a project's store and the global one
 *  in one database, and Worldline's two schemas allow it. */
const prepareNotes = prepareTable('note');

const isBusy = (error: unknown): boolean =>
  isSqlError(error) && error.reason._tag === 'LockTimeoutError';

/** Check the driver in context with stores of its own under `directory`,
 *  where none may exist yet. */
export const checkStoreDriver = Effect.fn('checkStoreDriver')(function* (
  directory: string,
) {
  const driver = yield* StoreDriver;
  const project: StoreLocation = {
    kind: 'project',
    directory: `${directory}/project`,
    name: 'check.db',
    create: true,
  };

  const absent = yield* driver
    .open({ ...project, create: false }, prepareItems)
    .pipe(Effect.scoped, Effect.flip);
  yield* holds(
    'an open that may not create a store fails as NotFound where there is none',
    PlatformError.isPlatformError(absent) && absent.reason._tag === 'NotFound',
  );

  const blob = new Uint8Array([0, 1, 254, 255]);
  yield* Effect.scoped(
    Effect.gen(function* () {
      const { sql } = yield* driver.open(project, prepareItems);
      const add = (id: number, name: string, data: Uint8Array | null = null) =>
        sql.unsafe('INSERT INTO item VALUES (?, ?, ?)', [id, name, data]);
      const names = sql
        .unsafe<{ name: string }>('SELECT name FROM item ORDER BY id')
        .pipe(Effect.map((rows) => rows.map(({ name }) => name).join()));
      const ran: string[] = [];
      const after = (name: string) =>
        sql.afterCommit(Effect.sync(() => void ran.push(name)));

      let finished = false;
      Effect.runSync(
        sql.withTransaction(
          Effect.gen(function* () {
            yield* add(1, 'kept', blob);
            yield* after('outer');
            yield* sql
              .withTransaction(
                Effect.gen(function* () {
                  yield* add(2, 'undone');
                  yield* after('undone');
                  return yield* Effect.fail('undo');
                }),
              )
              .pipe(Effect.ignore);
            yield* sql.withTransaction(
              Effect.andThen(add(3, 'nested'), after('nested')),
            );
            yield* holds(
              'nothing registered with afterCommit runs before the commit',
              ran.length === 0,
            );
            finished = true;
          }),
        ),
      );
      yield* holds(
        'a transaction that awaits nothing finishes in the call that ran it',
        finished,
      );
      yield* holds(
        'a nested transaction that fails undoes only itself',
        (yield* names) === 'kept,nested',
      );
      yield* holds(
        'afterCommit runs once the outermost transaction commits, in order, without what a failed one registered',
        ran.join() === 'outer,nested',
      );

      const failure = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* add(4, 'undone');
            yield* after('undone');
            return yield* Effect.fail('undo');
          }),
        )
        .pipe(Effect.flip);
      yield* holds(
        'a transaction that fails leaves nothing behind and fails as its body did',
        failure === 'undo' &&
          (yield* names) === 'kept,nested' &&
          ran.length === 2,
      );
      const duplicate = yield* Effect.exit(add(1, 'again'));
      yield* holds(
        'a statement SQLite refuses fails',
        duplicate._tag === 'Failure' && (yield* names) === 'kept,nested',
      );

      const committed = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            yield* add(5, 'committed');
            yield* sql.afterCommit(Effect.die(new Error('a failed callback')));
            yield* after('next');
          }),
        )
        .pipe(
          Effect.exit,
          Effect.provideService(References.MinimumLogLevel, 'None'),
        );
      yield* holds(
        'a failed afterCommit callback fails neither the transaction nor the next callback',
        committed._tag === 'Success' && ran.at(-1) === 'next',
      );

      const second = yield* driver
        .open(project, prepareItems)
        .pipe(Effect.scoped, Effect.flip);
      yield* holds(
        'an open project store refuses a second holder as busy',
        isBusy(second),
      );
    }),
  );

  yield* Effect.scoped(
    Effect.gen(function* () {
      const { sql } = yield* driver.open(
        { ...project, create: false },
        (client) =>
          Effect.flatMap(client.stamp, (stamp) =>
            holds('a reopened store keeps its stamp', stamp === 7),
          ),
      );
      const [row] = yield* sql.unsafe<{ data: unknown }>(
        'SELECT data FROM item WHERE id = 1',
      );
      yield* holds(
        'a reopened store keeps its rows, and a blob reads back as a Uint8Array',
        row?.data instanceof Uint8Array && row.data.join() === blob.join(),
      );
    }),
  );

  const global: StoreLocation = {
    kind: 'global',
    directory: `${directory}/global`,
    name: 'check-global.db',
    create: true,
  };
  yield* Effect.scoped(
    Effect.gen(function* () {
      const { sql, foreignWrites } = yield* driver.open(global, prepareNotes);
      const other = yield* Effect.result(driver.open(global, prepareNotes));
      if (foreignWrites === null)
        return yield* holds(
          'a global store that reports no foreign writes refuses a second holder as busy',
          Result.isFailure(other) && isBusy(other.failure),
        );
      const before = yield* foreignWrites;
      yield* sql.unsafe("INSERT INTO note VALUES (1, 'own', NULL)");
      yield* holds(
        'foreignWrites does not change with a write of its own',
        (yield* foreignWrites) === before,
      );
      const { sql: foreign } = yield* Effect.fromResult(other);
      yield* foreign.unsafe("INSERT INTO note VALUES (2, 'foreign', NULL)");
      yield* holds(
        'foreignWrites changes once another holder wrote',
        (yield* foreignWrites) !== before,
      );
    }),
  );
});
