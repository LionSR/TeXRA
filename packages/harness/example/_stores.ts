/**
 * What Worldline relies on from a `StoreDriver`, as a program: give it yours,
 * and it fails with the first thing that does not hold. `15-store-drivers.ts`
 * runs it on Node and Bun, and `16-durable-object.ts` in a Durable Object.
 */
import { Cause, Effect, Exit, PlatformError, References, Result } from 'effect';
import { isSqlError } from 'effect/sql/SqlError';
import {
  StoreCheckFailed,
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
      `CREATE TABLE ${table} (
        id     INTEGER PRIMARY KEY,
        name   TEXT NOT NULL,
        data   BLOB,
        parent INTEGER REFERENCES ${table}(id) ON DELETE CASCADE
      ) STRICT`,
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

  const refused = yield* driver
    .open(project, () => Effect.fail('not this schema'))
    .pipe(Effect.scoped, Effect.flip);
  yield* holds(
    'an open whose `prepare` fails, fails as it did',
    refused === 'not this schema',
  );

  const blob = new Uint8Array([0, 1, 254, 255]);
  yield* Effect.scoped(
    Effect.gen(function* () {
      const { sql, reclaim, movedAside } = yield* driver.open(
        project,
        prepareItems,
      );
      yield* holds(
        'an open that found nothing damaged reports nothing moved aside',
        movedAside === null,
      );
      const add = (id: number, name: string, data: Uint8Array | null = null) =>
        sql.unsafe('INSERT INTO item (id, name, data) VALUES (?, ?, ?)', [
          id,
          name,
          data,
        ]);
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

      yield* holds(
        'a statement finishes in the call that ran it',
        Effect.runSync(names) === 'kept,nested',
      );

      /** How a transaction ends whose body writes, then runs `last`, once
       *  nothing it wrote or registered is found to have stayed. */
      const undone = Effect.fnUntraced(function* <E>(
        how: string,
        last: Effect.Effect<unknown, E>,
      ) {
        const exit = yield* sql
          .withTransaction(
            Effect.andThen(
              Effect.andThen(add(4, 'undone'), after('undone')),
              last,
            ),
          )
          .pipe(Effect.exit);
        yield* holds(
          `a transaction ${how} leaves nothing behind`,
          (yield* names) === 'kept,nested' && ran.length === 2,
        );
        return exit;
      });
      const failed = yield* undone('that fails', Effect.fail('undo'));
      yield* holds(
        'a transaction that fails, fails as its body did',
        Exit.isFailure(failed) && Cause.squash(failed.cause) === 'undo',
      );
      const defect = new Error('a defect');
      const died = yield* undone('that dies', Effect.die(defect));
      yield* holds(
        'a transaction that dies, dies as its body did',
        Exit.isFailure(died) &&
          Cause.hasDies(died.cause) &&
          Cause.squash(died.cause) === defect,
      );
      const interrupted = yield* undone(
        'that is interrupted',
        Effect.interrupt,
      );
      yield* holds(
        'a transaction that is interrupted, ends interrupted',
        Exit.isFailure(interrupted) &&
          Cause.hasInterruptsOnly(interrupted.cause),
      );
      const orphan = yield* undone(
        'that fails a statement',
        sql.unsafe(
          "INSERT INTO item (id, name, parent) VALUES (6, 'orphan', 99)",
        ),
      );
      yield* holds(
        'foreign keys are enforced, and a statement SQLite refuses fails with its SqlError',
        Exit.isFailure(orphan) && isSqlError(Cause.squash(orphan.cause)),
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

      yield* sql.unsafe('DELETE FROM item WHERE id = 5');
      yield* reclaim;
      yield* holds(
        'giving back the space of a deletion keeps every other row',
        (yield* names) === 'kept,nested',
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
      yield* sql.unsafe("INSERT INTO note (id, name) VALUES (1, 'own')");
      yield* holds(
        'foreignWrites does not change with a write of its own',
        (yield* foreignWrites) === before,
      );
      const { sql: foreign } = yield* Effect.fromResult(other);
      const add = foreign.unsafe(
        "INSERT INTO note (id, name) VALUES (2, 'foreign')",
      );
      yield* holds(
        'a transaction holds the write lock before its first statement',
        isBusy(yield* sql.withTransaction(Effect.flip(add))),
      );
      yield* add;
      yield* holds(
        'foreignWrites changes once another holder wrote',
        (yield* foreignWrites) !== before,
      );
    }),
  );

  const inMemory = driver.open('memory', (client) =>
    Effect.andThen(
      Effect.flatMap(client.stamp, (stamp) =>
        holds('every store in memory starts empty', stamp === 0),
      ),
      prepareItems(client),
    ),
  );
  const memory = yield* Effect.andThen(inMemory, inMemory).pipe(
    Effect.scoped,
    Effect.result,
  );
  yield* holds(
    'a driver without stores in memory fails their open as StoreCheckFailed',
    Result.isSuccess(memory) || memory.failure instanceof StoreCheckFailed,
  );
});
