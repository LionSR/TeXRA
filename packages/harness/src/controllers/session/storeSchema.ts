/**
 * The stores' physical schemas: their tables, columns, indexes and PRAGMAs,
 * the open sequence that brings a file to them, and each schema's `version`
 * in SQLite's `user_version`. A project store ({@link PROJECT_SCHEMA}) holds
 * the event tables and its own current values; the global store
 * ({@link GLOBAL_SCHEMA}) holds current values and the input history alone.
 *
 * The physical stamp identifies incompatible DDL and the project store's
 * v1 baseline. Within that baseline, row kinds carry their own versions
 * (`rowVersions.ts`), and `rowCodec.ts` skips a row at a version it does
 * not read. An unstamped file gets the schema. A file stamped with another
 * schema fails the open unchanged: an earlier one has no step to this one
 * (there is no migration), a later one is a newer build's. A file SQLite
 * reports damaged is renamed aside and a fresh store opened. A file an
 * earlier build made may hold a `stored_kind` table, which nothing reads.
 * The activation index selects two row kinds by name. Only the codec
 * interprets their versions and payloads.
 */
import { Clock, Effect, Exit, FileSystem, Scope } from 'effect';
import { logFailure, withLogChannel } from '@logger/effectLog';
import { pathExists } from '@utils/files/fsEntryExists';
import { PROJECT_STORE_FORMAT } from '@utils/system/appNamespace';
import {
  isDamaged,
  pragmaValue,
  run,
  STORE_FILE_SUFFIXES,
  StoreCheckFailed,
  type Sql,
} from './storeAside';

const CHANNEL = 'sessionDatabase';

/** A store's file name under its storage root: a project's names the row
 *  format it holds, the global store keeps its original name. */
export const storeFileName = (
  namespace: string,
  kind: 'project' | 'global',
): string =>
  kind === 'project'
    ? `${namespace}.${PROJECT_STORE_FORMAT}.db`
    : `${namespace}.db`;

/** One kind of store's DDL. */
interface StoreSchema {
  /** The stamp of this DDL, which a file of another stamp fails against. */
  readonly version: number;
  /** The tables a new file gets, with the stamp. */
  readonly tables: readonly string[];
  /** What any build adds without a bump (`CREATE … IF NOT EXISTS` at every
   *  open). */
  readonly additive: readonly string[];
}

/** The current values (`currentValues.ts`), and the index their listing
 *  by age reads. */
const CURRENT_VALUE = `CREATE TABLE IF NOT EXISTS current_value (
    family  TEXT NOT NULL,
    key     TEXT NOT NULL,
    value   TEXT NOT NULL,
    at      INTEGER NOT NULL,
    PRIMARY KEY (family, key)
  ) STRICT, WITHOUT ROWID`;
const CURRENT_VALUE_AT = `CREATE INDEX IF NOT EXISTS current_value_at ON current_value(family, at)`;

/**
 * The global store: the application's current values and the terminal's
 * input history. It holds no run, so no event table and no projection.
 */
export const GLOBAL_SCHEMA: StoreSchema = Object.freeze({
  version: 107,
  tables: Object.freeze([
    CURRENT_VALUE,
    `CREATE TABLE IF NOT EXISTS input_history (
    id    INTEGER PRIMARY KEY AUTOINCREMENT,
    at    INTEGER NOT NULL,
    value TEXT NOT NULL
  ) STRICT`,
  ]),
  additive: Object.freeze([CURRENT_VALUE_AT]),
});

/**
 * A project store's tables. `commit` is a SQLite keyword, so the column
 * is quoted at every site. `STRICT` makes a wrong-typed value an error at
 * insert rather than a surprise at read.
 *
 * `event_sequence` is one aggregate: a local integer surrogate `id` (never
 * outside the file), the `(kind, logical_id)` the codec maps a run id to
 * (`kind` is `run`; a row under any other kind is an earlier build's), the
 * durable `uid`, its sequence counter, its parent
 * edge, and two lifecycle facts written by the transaction that makes
 * them: `start_commit` (the commit of seq 1) and `closed_by` (the
 * deletion marker's commit, `NULL` while open). The foreign keys are the
 * collection mechanism: deleting an aggregate cascades to its dependents,
 * its events, their blob links and its projections, and the last link's
 * deletion takes its blob (`event_blob_collect`).
 *
 * `event_blob` links a row to each blob it needs kept: `inline` is 1 for a
 * string the codec moved out of the row, which a read inflates back, and 0
 * for a media address the row names, never inflated.
 */
const PROJECT_TABLES = [
  `CREATE TABLE IF NOT EXISTS event_sequence (
    id           INTEGER PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind <> ''),
    logical_id   TEXT NOT NULL CHECK (logical_id <> ''),
    uid          TEXT NOT NULL UNIQUE,
    seq          INTEGER NOT NULL CHECK (seq >= 1),
    start_commit INTEGER,
    parent_id    INTEGER REFERENCES event_sequence(id) ON DELETE CASCADE,
    closed_by    INTEGER,
    UNIQUE (kind, logical_id)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS blob (
    digest TEXT PRIMARY KEY CHECK (length(digest) = 64),
    value  BLOB NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS event (
    "commit"  INTEGER PRIMARY KEY AUTOINCREMENT,
    aggregate INTEGER NOT NULL REFERENCES event_sequence(id) ON DELETE CASCADE,
    seq       INTEGER NOT NULL,
    type      TEXT NOT NULL,
    version   INTEGER NOT NULL CHECK (version >= 1),
    at        INTEGER NOT NULL,
    data      TEXT NOT NULL,
    UNIQUE (aggregate, seq)
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS event_blob (
    "commit" INTEGER NOT NULL REFERENCES event("commit") ON DELETE CASCADE,
    digest   TEXT NOT NULL REFERENCES blob(digest),
    inline   INTEGER NOT NULL CHECK (inline IN (0, 1)),
    PRIMARY KEY ("commit", digest)
  ) STRICT, WITHOUT ROWID`,
  CURRENT_VALUE,
];

/** The two bounds of a run activation, shared by the partial index and
 * the query that reads it. */
export const LIFECYCLE_ROWS = "type IN ('run.activate', 'run.end')";

/** A reasoning message has a position only in the full export. */
export const THINKING_ROLE = 3;

/** Counts at a block boundary let a page skip earlier commits. */
const CONVERSATION_BLOCK = 128;

/** The tables covered by each projection checkpoint. */
export const PROJECTION_TABLES = Object.freeze({
  listing: Object.freeze(['listing_entry', 'follow_up', 'run_display']),
  usage: Object.freeze(['run_usage', 'model_activity']),
  cards: Object.freeze(['call_card']),
  conversation: Object.freeze(['conversation_part', 'conversation_counts']),
  results: Object.freeze(['tool_effect']),
});

/**
 * What a project store adds without a bump: the projection tables, which
 * carry their own versions in `projection_state` (`projections.ts`), the
 * indexes, each serving one lookup the reads make, named for the columns it
 * keys, and the blob collector.
 */
const PROJECT_ADDITIVE = [
  `CREATE TABLE IF NOT EXISTS projection_state (
    name           TEXT PRIMARY KEY,
    version        INTEGER NOT NULL,
    through_commit INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS projection_inputs (
    name     TEXT PRIMARY KEY REFERENCES projection_state(name) ON DELETE CASCADE,
    versions TEXT NOT NULL
  ) STRICT, WITHOUT ROWID`,
  // Replacing a database invalidates task handles as well as read positions.
  // Repairing this one invalidates only the positions.
  `CREATE TABLE IF NOT EXISTS history_revision (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    history_id TEXT NOT NULL DEFAULT (hex(randomblob(16))),
    revision TEXT NOT NULL DEFAULT (hex(randomblob(16)))
  ) STRICT`,
  `INSERT INTO history_revision(id) SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM history_revision)`,
  `CREATE TRIGGER IF NOT EXISTS history_repaired AFTER DELETE ON projection_state
    WHEN OLD.name = 'listing'
    BEGIN UPDATE history_revision SET revision=hex(randomblob(16)); END`,
  // A checkpoint cannot cover a table the open is about to recreate.
  `DELETE FROM projection_state WHERE name IN (
    SELECT p.key FROM json_each('${JSON.stringify(PROJECTION_TABLES)}') p, json_each(p.value) t
    WHERE t.value NOT IN (SELECT name FROM sqlite_schema WHERE type='table')
  )`,
  `CREATE TABLE IF NOT EXISTS listing_entry (
    aggregate INTEGER NOT NULL REFERENCES event_sequence(id) ON DELETE CASCADE,
    key       TEXT NOT NULL,
    "commit"  INTEGER NOT NULL,
    PRIMARY KEY (aggregate, key)
  ) STRICT, WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS run_display (
    "commit" INTEGER PRIMARY KEY REFERENCES event("commit") ON DELETE CASCADE,
    data     TEXT NOT NULL
  ) STRICT`,
  // Keep the delivery id after consumption. Only pending deliveries
  // belong to the listing, and only work from a run can earn a report.
  // The sender is [runId, uid]. A name alone cannot receive a report.
  `CREATE TABLE IF NOT EXISTS follow_up (
    aggregate INTEGER NOT NULL REFERENCES event_sequence(id) ON DELETE CASCADE,
    id        TEXT NOT NULL,
    queued    INTEGER,
    consumed  INTEGER,
    sender    TEXT,
    PRIMARY KEY (aggregate, id)
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS follow_up_pending
    ON follow_up(aggregate, queued) WHERE consumed IS NULL`,
  `CREATE INDEX IF NOT EXISTS follow_up_sender
    ON follow_up(aggregate, consumed) WHERE sender IS NOT NULL`,
  `CREATE TABLE IF NOT EXISTS run_usage (
    aggregate INTEGER PRIMARY KEY REFERENCES event_sequence(id) ON DELETE CASCADE,
    "commit"  INTEGER NOT NULL,
    usage     TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS model_activity (
    "commit" INTEGER PRIMARY KEY REFERENCES event("commit") ON DELETE CASCADE,
    usage    TEXT
  ) STRICT`,
  `CREATE TABLE IF NOT EXISTS call_card (
    aggregate INTEGER NOT NULL REFERENCES event_sequence(id) ON DELETE CASCADE,
    card      TEXT NOT NULL,
    stage     TEXT,
    "commit"  INTEGER NOT NULL,
    PRIMARY KEY (aggregate, card)
  ) STRICT, WITHOUT ROWID`,
  // Conversation entries are in order of first appearance. A result
  // immediately follows its call even when other calls finished first.
  `CREATE TABLE IF NOT EXISTS conversation_part (
    aggregate INTEGER NOT NULL REFERENCES event_sequence(id) ON DELETE CASCADE,
    slot      TEXT,
    part      INTEGER NOT NULL,
    first     INTEGER NOT NULL,
    ordinal   INTEGER NOT NULL,
    source    INTEGER,
    role      INTEGER,
    status    TEXT,
    name      TEXT,
    PRIMARY KEY (aggregate, first, ordinal, part)
  ) STRICT, WITHOUT ROWID`,
  `CREATE UNIQUE INDEX IF NOT EXISTS conversation_slots
    ON conversation_part(aggregate, slot, part) WHERE slot IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS conversation_replies
    ON conversation_part(aggregate, role) WHERE role IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS conversation_open
    ON conversation_part(aggregate) WHERE status = 'in_progress'`,
  // The superseded single count has triggers on conversation_part.
  // Stop maintaining it when this projection is rebuilt.
  `DROP TRIGGER IF EXISTS conversation_append`,
  `DROP TRIGGER IF EXISTS conversation_visibility`,
  `DROP TABLE IF EXISTS conversation_block`,
  // The full export and display pages number different messages. At
  // each boundary, count both in one scan of the preceding block.
  `CREATE TABLE IF NOT EXISTS conversation_counts (
    aggregate INTEGER NOT NULL REFERENCES event_sequence(id) ON DELETE CASCADE,
    start     INTEGER NOT NULL,
    skipped   INTEGER NOT NULL,
    shown     INTEGER NOT NULL,
    delta     INTEGER NOT NULL DEFAULT 0,
    shown_delta INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (aggregate, start)
  ) STRICT, WITHOUT ROWID`,
  `CREATE INDEX IF NOT EXISTS conversation_positions
    ON conversation_counts(aggregate, skipped)`,
  `CREATE INDEX IF NOT EXISTS conversation_shown
    ON conversation_counts(aggregate, shown)`,
  `CREATE TRIGGER IF NOT EXISTS conversation_counts_append AFTER INSERT ON conversation_part
    WHEN NEW.first >= coalesce((SELECT max(start) + ${CONVERSATION_BLOCK} FROM conversation_counts
      WHERE aggregate=NEW.aggregate), 0)
    BEGIN
      INSERT INTO conversation_counts (aggregate, start, skipped, shown)
      SELECT NEW.aggregate, NEW.first, coalesce(max(b.skipped), 0) + count(p.role),
        coalesce(max(b.shown), 0) + count(*) FILTER (WHERE p.role <> ${THINKING_ROLE})
      FROM (SELECT * FROM conversation_counts WHERE aggregate=NEW.aggregate
        ORDER BY start DESC LIMIT 1) b
      LEFT JOIN conversation_part p ON p.aggregate=b.aggregate
        AND p.first>=b.start AND p.first<NEW.first;
    END`,
  `CREATE INDEX IF NOT EXISTS conversation_counts_deltas
    ON conversation_counts(aggregate, start) WHERE delta<>0 OR shown_delta<>0`,
  // A result appearing or disappearing shifts subsequent counts.
  // Record the change at the next boundary. A block opened later
  // already counts any changes in the preceding block.
  `CREATE TRIGGER IF NOT EXISTS conversation_counts_change AFTER UPDATE OF role ON conversation_part
    WHEN OLD.role IS NOT NEW.role
    BEGIN
      UPDATE conversation_counts SET
        delta = delta + (NEW.role IS NOT NULL) - (OLD.role IS NOT NULL),
        shown_delta = shown_delta + coalesce(NEW.role <> ${THINKING_ROLE}, 0)
                                  - coalesce(OLD.role <> ${THINKING_ROLE}, 0)
      WHERE aggregate=NEW.aggregate AND start=(
        SELECT min(start) FROM conversation_counts
        WHERE aggregate=NEW.aggregate AND start>NEW.first);
    END`,
  // The writer only appends. After a repair all projections must read
  // the original events again. Otherwise an old model_activity entry or
  // run_display body can hide the repaired row from another projection.
  // Normal deletion collects the whole aggregate, including its indexes.
  // An ordinary insert is past every checkpoint. A new blob is written
  // before its links, so any existing link belongs to an older row.
  ...[
    ['event', 'event_sequence WHERE id = OLD.aggregate'],
    ['event_blob', 'event WHERE "commit" = OLD."commit"'],
    ['blob', 'event_blob WHERE digest = OLD.digest'],
  ].flatMap(([table, owner]) => [
    `CREATE TRIGGER IF NOT EXISTS projection_recheck_${table} AFTER UPDATE ON ${table}
       BEGIN DELETE FROM projection_state; END`,
    `CREATE TRIGGER IF NOT EXISTS projection_remove_${table} AFTER DELETE ON ${table}
       WHEN EXISTS (SELECT 1 FROM ${owner})
       BEGIN DELETE FROM projection_state; END`,
    `CREATE TRIGGER IF NOT EXISTS projection_restore_${table} AFTER INSERT ON ${table}
       WHEN EXISTS (SELECT 1 FROM ${
         table === 'blob'
           ? 'event_blob WHERE digest = NEW.digest AND inline = 1'
           : 'projection_state WHERE through_commit >= NEW."commit"'
       })
       BEGIN DELETE FROM projection_state; END`,
  ]),
  `CREATE TABLE IF NOT EXISTS tool_effect (
    "commit"  INTEGER PRIMARY KEY REFERENCES event("commit") ON DELETE CASCADE,
    reuse_key TEXT,
    paths     TEXT
  ) STRICT`,
  `CREATE INDEX IF NOT EXISTS tool_effect_reuse
    ON tool_effect(reuse_key) WHERE reuse_key IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS event_sequence_parent
    ON event_sequence(parent_id) WHERE parent_id IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS event_aggregate_type ON event(aggregate, type, seq)`,
  // The commit is the rowid. SQLite orders entries of one aggregate by it.
  `CREATE INDEX IF NOT EXISTS event_lifecycle ON event(aggregate) WHERE ${LIFECYCLE_ROWS}`,
  `CREATE INDEX IF NOT EXISTS event_type_commit ON event(type, "commit")`,
  `CREATE INDEX IF NOT EXISTS event_blob_digest ON event_blob(digest)`,
  CURRENT_VALUE_AT,
  // Collection by reachability: a blob goes with the last row linking it,
  // which the cascade from a collected aggregate removes. The link's
  // foreign key refuses deleting a blob any row still links.
  `CREATE TRIGGER IF NOT EXISTS event_blob_collect AFTER DELETE ON event_blob
    WHEN NOT EXISTS (SELECT 1 FROM event_blob r WHERE r.digest = OLD.digest)
    BEGIN DELETE FROM blob WHERE digest = OLD.digest; END`,
];

/** A project's store: its runs' events, their projections, and the
 *  project's own current values. */
export const PROJECT_SCHEMA: StoreSchema = Object.freeze({
  // Refuse an earlier project file restored under the v1 filename: its rows
  // use development versions, some with the same numbers as the baseline.
  version: 108,
  tables: Object.freeze(PROJECT_TABLES),
  additive: Object.freeze(PROJECT_ADDITIVE),
});

const verifyPragma = Effect.fnUntraced(function* (
  sql: Sql,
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
const incrementalVacuum = Effect.fnUntraced(function* (sql: Sql) {
  yield* run(sql, 'PRAGMA auto_vacuum = INCREMENTAL');
  if ((yield* pragmaValue(sql, 'auto_vacuum')) !== 2) yield* run(sql, 'VACUUM');
});

/** Whether the file is already this build's store (false: an unstamped
 *  file, which the caller gives the schema). A newer build's schema and an
 *  earlier build's, which this build has no step from, fail the open. */
const checkStamps = Effect.fnUntraced(function* (
  sql: Sql,
  path: string,
  { version }: StoreSchema,
) {
  const stored = Number(yield* pragmaValue(sql, 'user_version'));
  if (stored === version) return true;
  if (stored === 0) return false;
  return yield* new StoreCheckFailed({
    message:
      stored > version
        ? `Session store ${path} has schema ${stored}, newer than this build's ${version}: a newer build opens it.`
        : `Session store ${path} was written by an earlier build (schema ${stored}; this build writes ${version}) and this build keeps no compatibility with it; move it away to create a fresh store there.`,
  });
});

/** The filename SQLite opens as a store held in memory, not in a file: it
 *  journals in memory, is never vacuumed and is never moved aside. */
export const IN_MEMORY_STORE = ':memory:';

/**
 * Bring an open connection to the store this build writes: pragmas, and the
 * schema stamped on a new file.
 *
 * The driver sets `busy_timeout` before enabling WAL, and that order is
 * load-bearing: `journal_mode = WAL` takes an exclusive lock, and at zero a
 * second process opening the same file lost appends to `SQLITE_BUSY`. Once the
 * store is ready the timeout drops to a 25 ms slice, and the global store,
 * the one store other processes write, retries a busy transaction on its own
 * fiber schedule instead of freezing the host thread in SQLite. `synchronous = NORMAL` is the WAL-safe setting: `FULL` cost
 * 1.4x to 1.8x, and `kill -9` mid-transaction lost nothing at `NORMAL`.
 *
 * A new file gets the schema under the write lock, which a second process
 * finds stamped.
 */
const prepareStore = Effect.fnUntraced(function* (
  sql: Sql,
  path: string,
  filename: string,
  schema: StoreSchema,
) {
  const persistent = filename !== IN_MEMORY_STORE;
  yield* run(sql, 'PRAGMA foreign_keys = ON');
  yield* run(sql, 'PRAGMA synchronous = NORMAL');
  yield* verifyPragma(sql, 'journal_mode', persistent ? 'wal' : 'memory');
  yield* verifyPragma(sql, 'foreign_keys', 1);
  const applyAdditions = Effect.forEach(
    schema.additive,
    (statement) => run(sql, statement),
    { discard: true },
  );
  let initialized = false;
  if (!(yield* checkStamps(sql, path, schema))) {
    if (persistent) yield* incrementalVacuum(sql);
    initialized = yield* Effect.gen(function* () {
      // Another process may have stamped the file while this one waited.
      if (yield* checkStamps(sql, path, schema)) return false;
      for (const statement of schema.tables) yield* run(sql, statement);
      yield* applyAdditions;
      yield* run(sql, `PRAGMA user_version = ${schema.version}`);
      return true;
    }).pipe(sql.withTransaction);
  }
  if (!initialized) yield* applyAdditions;
  if (persistent) {
    yield* run(sql, 'PRAGMA journal_size_limit = 1048576');
  }
  yield* run(sql, 'PRAGMA busy_timeout = 25');
});

/** Pages one reclaim step frees at most: a few milliseconds of the lock. */
const RECLAIM_PAGES = 256;

/**
 * Give the pages a collection freed back to the filesystem, once it
 * commits, in autocommit steps of `incremental_vacuum(N)`, so another
 * fiber's write on this connection waits on one step, never the whole
 * reclaim (only a project store collects, and its holder is its one writer). A driver that
 * steps a statement to its end frees N pages a step, one that steps it once
 * frees one; either way the steps run until the freelist is empty or stops
 * shrinking. It is not interrupted, as the collection is not: a session that
 * closes first would leave the pages. A step that fails ends it, and the
 * next collection reclaims the rest.
 */
export const reclaimFreePages = (sql: Sql, path: string) =>
  Effect.gen(function* () {
    const free = () =>
      pragmaValue(sql, 'freelist_count').pipe(Effect.map(Number));
    for (let left = yield* free(); left > 0;) {
      yield* run(sql, `PRAGMA incremental_vacuum(${RECLAIM_PAGES})`);
      const now = yield* free();
      if (now >= left) return;
      left = now;
    }
  }).pipe(
    Effect.uninterruptible,
    Effect.catch(
      logFailure(
        CHANNEL,
        `Could not return the pages freed in ${path} to the filesystem; the next collection retries.`,
      ),
    ),
  );

/**
 * Open the store at `filename` through `connect` and bring it to `schema`. A file
 * SQLite reports damaged or not a database (`SQLITE_CORRUPT`,
 * `SQLITE_NOTADB`) at open is closed, moved aside with its WAL and
 * shared-memory files to `<file>.corrupt-<stamp>`, and a fresh store opens
 * in its place. Mid-session corruption fails its read instead: a file
 * another connection may hold is never moved while open.
 */
export const openStore = Effect.fnUntraced(function* <E, R>(
  connect: Effect.Effect<Sql, E, R | Scope.Scope>,
  path: string,
  filename: string,
  schema: StoreSchema,
) {
  const fs = yield* FileSystem.FileSystem;
  const outer = yield* Effect.scope;
  // The first open in a scope of its own, which a failed open closes: the
  // file is moved only while no connection of this process holds it.
  const scope = yield* Scope.fork(outer, 'sequential');
  const first = yield* connect.pipe(
    Effect.tap((sql) => prepareStore(sql, path, filename, schema)),
    Scope.provide(scope),
    Effect.onError(() => Scope.close(scope, Exit.void)),
    Effect.exit,
  );
  if (Exit.isSuccess(first)) return { sql: first.value, movedAside: null };
  if (filename === IN_MEMORY_STORE || !isDamaged(first.cause))
    return yield* Effect.failCause(first.cause);
  const aside = `${filename}.corrupt-${yield* Clock.currentTimeMillis}`;
  for (const suffix of STORE_FILE_SUFFIXES) {
    if (yield* pathExists(fs, `${filename}${suffix}`))
      yield* fs.rename(`${filename}${suffix}`, `${aside}${suffix}`);
  }
  yield* Effect.logWarning(
    `Session store ${path} is damaged; it was moved to ${aside} and a fresh store opened.`,
  ).pipe(withLogChannel(CHANNEL));
  const sql = yield* connect;
  yield* prepareStore(sql, path, filename, schema);
  return { sql, movedAside: { path, aside } };
});
