/** Persistent test sessions and faults in their SQLite stores. */

// Node.js imports
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Third-party imports
import { Context, Effect, type Scope } from 'effect';

// Local imports - session
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { SessionRoots, type WorkspaceRoots } from '@platform/workspaceRoots';
import {
  type RunId,
  SessionRowSchema,
  type SessionRowDraft,
} from '@shared/schemas';
import {
  Database,
  DatabaseWriteFailed,
  type SessionOpenError,
} from '@shared/session/database';

import {
  listSessions,
  type SessionMap,
} from '@controllers/session/sessionLayer';
import { storeFileName } from '@controllers/session/storeSchema';
import { type FakeHost, sessionHandleOf, TestSession } from './testKernel';
import type { Sessions } from '@texra-ai/worldline';

/** The store the open session at `storage` runs on. */
const sessionDatabase = (storage: string) =>
  Effect.flatMap(listSessions, (open) => {
    const session = open.find(
      (context) => Context.get(context, SessionRoots).storage === storage,
    );
    return session === undefined
      ? Effect.die(new Error(`No session is open at ${storage}.`))
      : Effect.succeed(Context.get(session, Database));
  });

/** Fail the next append containing this kind of row. All other batches
 *  reach the session's real store. The caller's scope restores it even
 *  if the test exits before the matching write. */
export const failNextAppend = Effect.fnUntraced(function* (
  storage: string,
  type: SessionRowDraft['type'],
) {
  const database = yield* sessionDatabase(storage);
  const original = database.appendAll;
  let pending = true;
  const appendAll: typeof original = (drafts) =>
    Effect.suspend(() => {
      if (!pending || !drafts.some((row) => row.type === type))
        return original(drafts);
      pending = false;
      const cause = new Error(`injected appendAll fault (${type})`);
      return Effect.fail(new DatabaseWriteFailed({ path: storage, cause }));
    });
  yield* Effect.acquireRelease(
    Effect.sync(() => Object.assign(database, { appendAll })),
    () => Effect.sync(() => Object.assign(database, { appendAll: original })),
  );
});

/** The project store's file under a test session's storage root. */
export const storeFile = (storage: string) =>
  join(storage, storeFileName('texra', 'project'));

/**
 * Rebuild a copy of the clean store as a process killed after commit `n`
 * left it: every durable table at the cut,
 * not the later store with rows cut away. Rows, their blobs and sequences
 * go back to commit `n`; current values written after the cut's
 * clock go (one the later run overwrote in place reads as never written).
 * The projections rebuild from the rows on open.
 */
export function crashAt(clean: string, storage: string, n: number): void {
  mkdirSync(storage, { recursive: true });
  cpSync(clean, storeFile(storage));
  const db = new DatabaseSync(storeFile(storage));
  try {
    const at = db
      .prepare(
        'SELECT at FROM event WHERE "commit" <= ? ORDER BY "commit" DESC LIMIT 1',
      )
      .get(n)?.at;
    db.exec(`
      DELETE FROM projection_state;
      DELETE FROM event_blob WHERE "commit" > ${n};
      DELETE FROM event WHERE "commit" > ${n};
      DELETE FROM event_sequence WHERE id NOT IN (SELECT aggregate FROM event);
      DELETE FROM blob WHERE digest NOT IN (SELECT digest FROM event_blob);
      UPDATE event_sequence SET
        seq = (SELECT max(seq) FROM event WHERE aggregate = event_sequence.id),
        closed_by = CASE WHEN closed_by > ${n} THEN NULL ELSE closed_by END;
      DELETE FROM current_value WHERE at > ${Number(at ?? 0)};
      UPDATE sqlite_sequence SET seq = ${n} WHERE name = 'event';
    `);
  } finally {
    db.close();
  }
}

/**
 * Read the store at `storage` as another process sees it: a session holds
 * its store exclusively, so a copy of the file and its WAL is opened, read
 * by `read`, and removed.
 */
export const readStoreSnapshot = <A>(
  storage: string,
  read: (db: DatabaseSync) => A,
): A => {
  const dir = mkdtempSync(join(tmpdir(), 'texra-store-snapshot-'));
  try {
    const copy = storeFile(dir);
    cpSync(storeFile(storage), copy);
    const wal = `${storeFile(storage)}-wal`;
    if (existsSync(wal)) cpSync(wal, `${copy}-wal`);
    const db = new DatabaseSync(copy);
    try {
      return read(db);
    } finally {
      db.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/** Every row type: `reads.rows` reads only the types it is given. */
const ROW_TYPES = SessionRowSchema.members.map(
  (schema) => schema.fields.type.literal,
);

/** Every row of run `runId` the open session's store at `storage` holds, in
 *  sequence order, decoded as the session's own reads decode them. */
export const storedRows = (storage: string, runId: RunId) =>
  Effect.flatMap(sessionDatabase(storage), (database) =>
    database.reads.rows(runId, ROW_TYPES),
  );

/**
 * A session over `roots` (the fake host's, unless named) on the calling
 * block's process, its history in the root's SQLite store, opened as by a
 * host whose person answers from the view, so a request its runs open waits
 * for a decision. Returns the internal handle the suites drive runs on; the
 * session closes with the scope.
 */
export const persistentTestSession = (
  roots?: WorkspaceRoots,
): Effect.Effect<
  Context.Context<SessionServices>,
  SessionOpenError,
  Sessions | SessionMap | FakeHost | Scope.Scope
> =>
  Effect.flatMap(
    TestSession.open(roots, { persistent: true, answeredFromView: true }),
    sessionHandleOf,
  );
