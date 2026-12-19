/**
 * The persistence substrate: the run history's one write path (on the
 * connection `storeConnection.ts` builds), the aggregate lifecycle, deletion and
 * collection, and the reads. One database per session root
 * (`SessionWorkspace`), never a process singleton; a project store is held
 * exclusively by the one process that opened it (`locking_mode =
 * EXCLUSIVE`); an ephemeral session runs the same schema in SQLite memory,
 * and a failed file open is an error, never the ephemeral mode. The global
 * storage root's store is `globalDatabaseLayer.ts`'s. `storeSchema.ts` owns the DDL and the open
 * sequence; `rowCodec.ts` every stored shape, by the fact kinds the process's
 * plugins contribute (this module reads no payload); `projections` the
 * projectors and their upkeep, run in this module's transactions. This
 * module owns the envelope: the publish clock, and the `seq` and `commit`
 * ordinals, none of which a caller supplies.
 */
import { join } from 'node:path';
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient';
import * as Reactivity from 'effect/reactivity/Reactivity';
import { isSqlError } from 'effect/sql/SqlError';
import {
  Clock,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Schema,
  Stream,
} from 'effect';
import { SessionWorkspace } from './sessionWorkspace';
import {
  DISPLAY_ROW_TYPES,
  isDisplayRow,
  toJsonValue,
  PRICED_ROW_TYPES,
  pricedUsage,
  TRACE_ROW_TYPES,
  type TranscriptSubscription,
  RunIdSchema,
  RunWorkspaceFilesSchema,
  type RunId,
  type TokenUsageStats,
  type DisplayRow,
  type RunParent,
  type SessionRow,
  NonNegativeIntSchema,
} from '@shared/schemas';
import {
  NO_RUN_ROWS,
  RECORD_ROW_TYPES,
  recordAfter,
} from '@shared/session/runRowReads';
import type { RowOf } from '@shared/session/runRowsShape';
import { InPublisherJob } from '@shared/session/sessionEvents';
import {
  AggregateStateSchema,
  Database,
  DatabaseOpenFailed,
  DatabaseAggregateClosed,
  RunChanged,
  type RunReads,
  type DatabaseReadFailed,
} from '@shared/session/database';
import { ToolRegistry, type ToolTable } from '@tools/toolTable';
import { readCallInput } from '@agent/runtime/loop/toolGuard';
import { AppNamespace } from '@utils/system/appNamespace';
import { currentValues } from './currentValues';
import { conversationReads } from './conversation';
import { decodeStoredUsage, projectionUpkeep } from './projections';
import {
  DISPLAY_COLUMNS,
  MODEL_ACTIVITY,
  EVENT_COLUMNS,
  EVENT_FROM,
  EVENT_JOINS,
  aggregateColumns,
  aggregateList,
  encodeDraft,
  prepareEventDraft,
  listedConfig,
  listedEnd,
  type SqlRow,
} from './rowCodec';
import {
  AGGREGATE,
  OPEN_RUN,
  displayParts,
  CARD_HISTORY_TYPES,
  PAGE_ROWS,
  CARD_ROW_TYPES,
  LISTED,
  READ_INBOX,
  READ_INPUT_STATUS,
  READ_LISTING,
  READ_LAST,
  READ_BINDING,
  READ_RUN_RECORD,
  READ_CHILD_RECORDS,
  rowReader,
  type CardInput,
} from './rowReader';
import { isBusy, isDamaged, mapDatabaseFailure } from './storeAside';
import { storeConnection } from './storeConnection';
import {
  IN_MEMORY_STORE,
  LIFECYCLE_ROWS,
  openStore,
  PROJECT_SCHEMA,
  reclaimFreePages,
  storeFileName,
} from './storeSchema';
/** The store file `name` under `storage`, by the directory's real path.
 *  SQLite makes only the file, so `create` makes the directory first. */
export const storeFile = Effect.fn('storeFile')(function* (
  storage: string,
  name: string,
  create: boolean,
) {
  const fs = yield* FileSystem.FileSystem;
  if (create) yield* fs.makeDirectory(storage, { recursive: true });
  return join(yield* fs.realPath(storage), name);
});
/** A row or draft that contradicts the store's own protocol: a defect. */
const invariant = (message: string) => Effect.die(new Error(message));
/** Only a start can create a sequence. Only an existing open sequence
 *  can advance. The run's uid is generated once. */
const START_SEQUENCE = `INSERT INTO event_sequence (kind, logical_id, uid, seq)
  VALUES (?, ?, ?, 1) ON CONFLICT(kind, logical_id) DO NOTHING RETURNING id, seq, uid`;
const NEXT_SEQ = `UPDATE event_sequence SET seq = seq + 1
  WHERE kind = ? AND logical_id = ? AND closed_by IS NULL RETURNING id, seq, parent_id AS parent`;
const OPEN_PARENT = `SELECT id, uid FROM event_sequence
  WHERE kind = ? AND logical_id = ? AND closed_by IS NULL AND start_commit IS NOT NULL`;
const readUid = Schema.decodeUnknownSync(AggregateStateSchema.fields.uid);
/** Insert one row and read back the ordinal SQLite assigned it. */
const INSERT_EVENT = `
INSERT INTO event (aggregate, seq, type, version, at, data)
VALUES (?, ?, ?, ?, ?, ?)
RETURNING "commit" AS "commit"
`;
/** A fork often links a whole history of existing strings. Only a
 *  missing digest needs compression and insertion. An existing reference
 *  to that digest means the write restores an older row too. */
const MISSING_BLOBS = `SELECT j.value ->> 0 AS digest,
    EXISTS (SELECT 1 FROM event_blob r WHERE r.digest = j.value ->> 0 AND r.inline = 1) AS linked
  FROM json_each(?) j
  WHERE NOT EXISTS (SELECT 1 FROM blob b WHERE b.digest = j.value ->> 0)`;
/** Link a row to its blobs, bound as one `json_each(?)` array of
 *  `[digest, inline]` pairs. */
const INSERT_REFS = `INSERT INTO event_blob ("commit", digest, inline)
  SELECT ?, value ->> 0, value ->> 1 FROM json_each(?)`;
/** Each entry starts with `[kind, logicalId]`, the aggregate's unique
 *  key. A transcript query also binds the first sequence to read. */
const NAMED_AGGREGATES = `json_each(?) l
  CROSS JOIN event_sequence s
    ON s.kind = l.value ->> 0 AND s.logical_id = l.value ->> 1`;
const AGGREGATE_LIST = `SELECT s.id FROM ${NAMED_AGGREGATES}`;
/**
 * Stop and the check before deletion concern just the candidates. Collect
 * their parent edges upwards, once per distinct ancestor (UNION). A parent
 * starts before its children, so earlier starts cannot lead back to the
 * requested root. Walk down only those edges to distinguish other trees.
 */
const READ_DESCENDANTS = `WITH RECURSIVE
  root(id, started) AS (
    SELECT id, start_commit FROM event_sequence r
    WHERE kind = ? AND logical_id = ?
      AND EXISTS (SELECT 1 FROM event_sequence c WHERE c.parent_id = r.id)
  ),
  candidates(ordinal, runId, parent) AS MATERIALIZED (
    SELECT l.key, s.logical_id, s.parent_id FROM root r CROSS JOIN ${NAMED_AGGREGATES}
    WHERE s.closed_by IS NULL AND s.parent_id IS NOT NULL AND s.start_commit > r.started
  ),
  lineage(id, parent) AS (
    SELECT p.id, p.parent_id FROM candidates c CROSS JOIN event_sequence p ON p.id = c.parent
    WHERE p.closed_by IS NULL AND p.start_commit > (SELECT started FROM root)
    UNION
    SELECT p.id, p.parent_id FROM lineage a JOIN event_sequence p ON p.id = a.parent
    WHERE p.closed_by IS NULL AND p.start_commit > (SELECT started FROM root)
  ),
  below(id) AS (
    SELECT id FROM root
    UNION ALL SELECT a.id FROM below b CROSS JOIN lineage a ON a.parent = b.id
  )
  SELECT runId FROM candidates WHERE parent IN (SELECT id FROM below) ORDER BY ordinal`;
/** Runs' existence, the list bound as `AGGREGATE_LIST` binds: a run's
 *  parent is a run. */
const READ_STATE = `
SELECT s.logical_id AS aggregateId, s.uid,
  s.closed_by IS NOT NULL AS closed, p.logical_id AS parentId,
  s.start_commit AS startCommit
FROM event_sequence s LEFT JOIN event_sequence p ON p.id = s.parent_id
WHERE s.id IN (${AGGREGATE_LIST})`;

/** The kinds a run's record reads, as the JSON list its read binds. */
const RECORD_TYPES = JSON.stringify(RECORD_ROW_TYPES);
const inputStatus = (rows: readonly SessionRow[]) => {
  const { start, pausedAt, inputClosed } = rows.reduce(
    recordAfter,
    NO_RUN_ROWS,
  );
  return { start, pausedAt, inputClosed };
};
/** A run's aggregate `logical_id` column as the `RunId` it is. */
const runIdOf = Schema.decodeUnknownSync(RunIdSchema);
const editedPaths = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
/** The `event` table's autoincrement sequence: a non-negative integer. */
const EventSeqSchema = NonNegativeIntSchema;
/** Where a display page after a commit ends: at the last of the stored rows
 *  it covers. A page may end at any row, as each display row is shown from
 *  one stored row. No row: the page runs to the end. Counted in rows, so a
 *  stretch of collected commits bounds nothing. */
const DISPLAY_PAGE_END = `SELECT "commit" AS through FROM event
  WHERE "commit" > ? AND "commit" <= ? ORDER BY "commit" LIMIT 1 OFFSET ${PAGE_ROWS - 1}`;

/** What a display read shows of one decoded row: a display row itself, a
 *  response's text, a call row's tool cards (the stated card of each read
 *  off the tools `table` holds), then the `usage` row of a priced one;
 *  nothing else of a private row. A committed batch's display rows and
 *  every cold read are this function over their rows. */
function shownOver(table: ToolTable) {
  // A card states the input as its tool's schema read it.
  const statedCard: CardInput = (_, toolName, read) => {
    const raw = read();
    const input = toJsonValue(raw);
    const definition = table.get(toolName)?.definition;
    if (definition?.card === undefined) return { input };
    const { decoded } = readCallInput(definition, raw);
    const card = Exit.isSuccess(decoded)
      ? definition.card(decoded.value)
      : undefined;
    return card === undefined ? { input } : { input, card };
  };
  return (row: SessionRow): readonly DisplayRow[] => {
    const display = displayParts(row, statedCard);
    const usage = pricedUsage(row);
    if (usage !== null) {
      const { aggregateId, seq, commit, at } = row;
      display.push({ type: 'usage', usage, aggregateId, seq, commit, at });
    }
    return display;
  };
}
/** The kinds a display read selects, as the JSON list it binds: the display
 *  rows, and the rows {@link shownOver} shows something of (a response is a
 *  priced row). */
const DISPLAY_READ_TYPES = JSON.stringify([
  ...DISPLAY_ROW_TYPES,
  ...CARD_ROW_TYPES,
  ...PRICED_ROW_TYPES,
]);
/** Alongside the listing a view needs only the transcript and its
 *  boundaries. In particular it need not fetch past deliveries, settings
 *  or plugin facts. A full history still includes every display kind. */
const TRANSCRIPT_READ_TYPES = JSON.stringify([
  ...TRACE_ROW_TYPES,
  ...CARD_HISTORY_TYPES,
  ...PRICED_ROW_TYPES,
] satisfies SessionRow['type'][]);
// The end itself distinguishes an uncharged activation from a removed one.
const SPEND_TYPES = JSON.stringify([...PRICED_ROW_TYPES, 'run.end']);
const partNumber = Schema.decodeUnknownSync(NonNegativeIntSchema);
const CALL_READ_TYPES = JSON.stringify([...CARD_ROW_TYPES, 'tool.intent']);
/** Walk the commit index once. Sorting the matching rows of each type
 *  before applying LIMIT would sort the unread suffix on every page. */
const RANGE = `SELECT ${DISPLAY_COLUMNS} FROM event e NOT INDEXED ${EVENT_JOINS}
  WHERE e."commit" > ? AND e."commit" <= ? AND ${MODEL_ACTIVITY}`;
const BY_TYPE = `${RANGE} AND e.type IN (SELECT value FROM json_each(?))
  ORDER BY e."commit"`;
const CALL_PAGE = `${BY_TYPE} LIMIT ${PAGE_ROWS}`;

/** How a store is opened: a project store, created if absent
 *  (`persistent`) or only opened (`existing`), is held exclusively by this
 *  process for the connection's life; `ephemeral` runs in memory. */
type StoreMode = 'persistent' | 'existing' | 'ephemeral';

/** Why a project store did not open: another process holds it. */
export const STORE_HELD_MESSAGE =
  'Another process already has this project open; close it there first.';

export const databaseLayer = (
  mode: StoreMode,
): Layer.Layer<
  Database,
  DatabaseOpenFailed,
  SessionWorkspace | FileSystem.FileSystem | ToolRegistry | AppNamespace
> =>
  Layer.effect(
    Database,
    Effect.gen(function* () {
      const roots = yield* SessionWorkspace;
      const name = storeFileName(yield* AppNamespace, 'project');
      const path =
        mode === 'ephemeral' ? IN_MEMORY_STORE : join(roots.storage, name);
      const openFailed = (cause: unknown): DatabaseOpenFailed =>
        new DatabaseOpenFailed({ path, cause });
      const create = mode !== 'existing';
      // The store's directory is made unless the store must exist already.
      const filename =
        mode === 'ephemeral'
          ? IN_MEMORY_STORE
          : yield* storeFile(roots.storage, name, create).pipe(
              Effect.mapError(openFailed),
            );
      // A project store has one holder, this process, so the driver opens
      // it with no busy wait: a lock another process holds refuses the open
      // instead of waiting out the driver's timeout. The exclusive lock
      // below waits at most the 25 ms slice `prepareStore` leaves set.
      const { sql, movedAside } = yield* openStore(
        SqliteClient.make({
          filename: create
            ? filename
            : `file:${filename.replaceAll(/[%?#]/g, encodeURIComponent)}?mode=rw`,
          disableWAL: mode === 'ephemeral',
          busyTimeout: 0,
        }),
        path,
        filename,
        PROJECT_SCHEMA,
      ).pipe(
        Effect.catchIf(isBusy, () =>
          Effect.fail(openFailed(new Error(STORE_HELD_MESSAGE))),
        ),
        mapDatabaseFailure(openFailed),
      );
      if (mode !== 'ephemeral')
        // Taken once and kept for the connection's life: in WAL mode an
        // exclusive holder keeps the wal-index in its own memory, so no
        // other process reads or writes the store until it closes.
        yield* Effect.all([
          sql.unsafe('PRAGMA locking_mode = EXCLUSIVE'),
          sql.unsafe('BEGIN IMMEDIATE'),
          sql.unsafe('COMMIT'),
        ]).pipe(
          Effect.catchIf(isBusy, () =>
            Effect.fail(openFailed(new Error(STORE_HELD_MESSAGE))),
          ),
          mapDatabaseFailure(openFailed),
        );
      const highWater = "SELECT seq FROM sqlite_sequence WHERE name = 'event'";
      const commitFromRows = ([row]: readonly SqlRow[]) =>
        row === undefined
          ? 0
          : Schema.decodeUnknownSync(EventSeqSchema)(row.seq);
      const table = yield* ToolRegistry;
      const { factKinds } = table;
      const shown = shownOver(table);
      const store = storeConnection(sql, path, { shared: false });
      const {
        exec,
        execOne,
        own,
        transaction,
        transact,
        query,
        snapshot,
        writeFailed,
      } = store;
      const reader = rowReader(store, factKinds);
      const decodedRows = (statement: string, params: readonly unknown[]) =>
        exec(statement, params).pipe(Effect.flatMap(reader.read));
      const currentCommit = exec(highWater, []).pipe(
        Effect.map(commitFromRows),
      );
      // An aggregate and its open descendants. A descendant an earlier
      // deletion closed belongs to that deletion's marker alone, which
      // names its files and collects it.
      const dependents = `WITH RECURSIVE dependents(id) AS (
        SELECT id FROM event_sequence WHERE kind = ? AND logical_id = ?
        UNION ALL
        SELECT child.id FROM event_sequence child
        JOIN dependents parent ON child.parent_id = parent.id
        WHERE child.closed_by IS NULL
      )`;
      const deletionRuns = `${dependents}
        SELECT logical_id AS runId FROM event_sequence
        WHERE id IN (SELECT id FROM dependents) AND kind = 'run'
        ORDER BY runId
      `;
      // Taken out from under the closing tree first, so the tree's
      // collection does not cascade into an earlier marker's aggregate.
      const detachClosed = `${dependents}
        UPDATE event_sequence SET parent_id = NULL
        WHERE closed_by IS NOT NULL AND parent_id IN (SELECT id FROM dependents)
      `;
      const closeDependents = `${dependents}
        UPDATE event_sequence SET closed_by = ?
        WHERE id IN (SELECT id FROM dependents)
      `;
      // Named: for an `IN` list the planner walks the aggregate's seq index.
      const typedRows = `SELECT ${EVENT_COLUMNS} FROM event e
        INDEXED BY event_aggregate_type ${EVENT_JOINS}
        WHERE s.kind = ? AND s.logical_id = ? AND e.seq <= ?
          AND e.type IN (SELECT value FROM json_each(?)) ORDER BY e.seq`;
      // Seek backwards to the activation, then forwards to its next
      // boundary. A run can have rows before its first activation.
      const lifecycle = `WITH boundary AS NOT MATERIALIZED (
          SELECT * FROM event INDEXED BY event_lifecycle WHERE ${LIFECYCLE_ROWS}
        )
        SELECT ${EVENT_COLUMNS} FROM event_sequence s
        CROSS JOIN boundary e ON e.aggregate = s.id
        WHERE s.kind = ? AND s.logical_id = ? AND s.closed_by IS NULL
          AND e."commit" >= coalesce((
            SELECT a."commit" FROM boundary a
            WHERE a.aggregate = s.id AND a.type = 'run.activate' AND a."commit" <= ?
            ORDER BY a."commit" DESC LIMIT 1
          ), 1)
        ORDER BY e."commit" LIMIT 2`;
      // A deletion marker closes its run and stays its last row until collected.
      const pendingDeletions = `SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM}
        WHERE e.type = 'run.removed'`;
      // The third column of each named aggregate is its first wanted seq.
      // A run can have gained at most as many rows as the entire store.
      // Seek at most that far back on its sequence index, then check
      // the exact commit boundary. Read both counts in this snapshot.
      const displayAggregates = `SELECT l.key AS selection, ${DISPLAY_COLUMNS} FROM ${NAMED_AGGREGATES}
        CROSS JOIN event e ON e.aggregate = s.id
          AND e.seq >= max(l.value ->> 2, s.seq - ((${highWater}) - ?) + 1)
        WHERE s.closed_by IS NULL AND e."commit" > ? AND e."commit" <= ? AND ${MODEL_ACTIVITY}
          AND e.type IN (SELECT value FROM json_each(?))`;
      const readByRun = Effect.fnUntraced(function* (
        subscriptions: readonly TranscriptSubscription[],
        types: string,
        after: number,
        through = Number.MAX_SAFE_INTEGER,
      ) {
        if (!subscriptions.length) return [];
        const selected = subscriptions.map(({ id, fromSeq }) => [
          ...aggregateColumns(id),
          // Past the initial read, commits identify the gap even
          // if a new run has started under the same id.
          after === 0 ? fromSeq : 0,
        ]);
        const rows = yield* exec(displayAggregates, [
          JSON.stringify(selected),
          after,
          after,
          through,
          types,
        ]);
        // The type index skips private rows. Sort references here so SQLite
        // need not copy entire message bodies into a temporary sort table.
        const ordered = rows.toSorted(
          (a, b) =>
            Number(a.selection) - Number(b.selection) ||
            Number(a.seq) - Number(b.seq),
        );
        return (yield* reader.read(ordered)).flatMap(shown);
      });
      // A closed aggregate's sequence row, collected with its dependents
      // and rows by the foreign keys' cascade, and the blobs no other row
      // links by the schema's `event_blob_collect`.
      const closedBy = `SELECT id FROM event_sequence
        WHERE kind = ? AND logical_id = ? AND closed_by = ?`;
      const collectClosed = `DELETE FROM event_sequence
        WHERE kind = ? AND logical_id = ? AND closed_by = ?`;
      const readState = (ids: readonly RunId[]) =>
        Effect.map(exec(READ_STATE, [aggregateList(ids)]), (rows) =>
          rows.map((row) =>
            Schema.decodeUnknownSync(AggregateStateSchema)(row),
          ),
        );
      const upkeep = projectionUpkeep(store, reader);
      const catchUp = Effect.flatMap(currentCommit, upkeep.catchUp);
      const appendRows = Effect.fn('appendRows')(function* (
        prepared: readonly ReturnType<typeof prepareEventDraft>[],
        at: number,
      ) {
        if (reader.damaged.size) yield* upkeep.repair;
        const rows: SessionRow[] = [];
        for (const { draft, blobs } of prepared) {
          const columns = aggregateColumns(draft.aggregateId);
          const next = yield* draft.type === 'run.start'
            ? execOne(START_SEQUENCE, [...columns, crypto.randomUUID()])
            : execOne(NEXT_SEQ, columns);
          const seq = next?.seq;
          const aggregate = next?.id;
          if (typeof seq !== 'number' || typeof aggregate !== 'number') {
            if ((yield* readState([draft.aggregateId]))[0]?.closed)
              return yield* new DatabaseAggregateClosed({
                aggregateId: draft.aggregateId,
              });
            return yield* invariant(
              draft.type === 'run.start'
                ? `Run ${draft.aggregateId} already has a start.`
                : `Cannot append ${draft.type} before run.start on ${draft.aggregateId}.`,
            );
          }
          // The recorded uid and the deletion edge must name the same
          // parent, even if a later run reuses its logical id.
          let parent: RunParent | null = null;
          let parentAggregate: number | null = null;
          if (draft.type === 'run.start' && draft.parent !== null) {
            const owner = yield* execOne(
              OPEN_PARENT,
              aggregateColumns(draft.parent.id),
            );
            if (typeof owner?.id !== 'number')
              return yield* invariant(
                `Child creation requires an open parent: ${draft.parent.id}`,
              );
            parentAggregate = owner.id;
            parent = { ...draft.parent, uid: readUid(owner.uid) };
          }
          const body =
            draft.type === 'run.start'
              ? { ...draft, parent }
              : draft.type === 'run.removed'
                ? {
                    ...draft,
                    runIds: (yield* exec(deletionRuns, columns)).map((r) =>
                      runIdOf(r.runId),
                    ),
                  }
                : draft;
          const encoded = encodeDraft(body, blobs);
          const commit = (yield* execOne(INSERT_EVENT, [
            aggregate,
            seq,
            encoded.type,
            encoded.version,
            at,
            encoded.data,
          ]))?.commit;
          if (typeof commit !== 'number')
            return yield* invariant(
              `No commit assigned for aggregate ${draft.aggregateId}`,
            );
          if (encoded.links.size > 0) {
            const links = JSON.stringify([...encoded.links]);
            if (encoded.blobs.size > 0) {
              for (const { digest, linked } of yield* exec(MISSING_BLOBS, [
                links,
              ])) {
                const compress = encoded.blobs.get(String(digest));
                if (!compress) continue;
                if (linked === 1) yield* reader.deferRestored(String(digest));
                yield* exec('INSERT INTO blob (digest, value) VALUES (?, ?)', [
                  digest,
                  compress(),
                ]);
              }
            }
            // The foreign key refuses a reference whose bytes are missing.
            yield* exec(INSERT_REFS, [commit, links]);
          }
          if (draft.type === 'run.start')
            yield* exec(
              'UPDATE event_sequence SET start_commit = ?, parent_id = ? WHERE id = ?',
              [commit, parentAggregate, aggregate],
            );
          if (draft.type === 'run.removed') {
            yield* exec(detachClosed, columns);
            yield* exec(closeDependents, [...columns, commit]);
          }
          const child = next?.parent != null;
          if (body.type === 'run.start') {
            rows.push({ ...body, uid: readUid(next?.uid), seq, commit, at });
          } else if (body.type === 'run.config') {
            rows.push({
              ...body,
              config: listedConfig(body.config, child),
              seq,
              commit,
              at,
            });
          } else if (body.type === 'run.end') {
            rows.push({
              ...listedEnd(body, child),
              seq,
              commit,
              at,
            });
          } else rows.push({ ...body, seq, commit, at });
        }
        yield* upkeep.follow(rows);
        return yield* reader.withStages(rows);
      });
      // Every projection is caught up here, before the first read: from then
      // on this process is the store's one writer, and each append keeps
      // them current (`follow`).
      yield* transaction(catchUp, openFailed).pipe(
        Effect.repeat({ until: (done) => done }),
      );
      const reads: RunReads = {
        movedAside,
        calls: (from, through) =>
          Stream.paginate(from, (after) =>
            snapshot(
              Effect.gen(function* () {
                const page = yield* exec(CALL_PAGE, [
                  after,
                  through,
                  CALL_READ_TYPES,
                ]);
                // A row the decoder skipped still advances the page.
                const last = page.at(-1);
                const next =
                  last && page.length === PAGE_ROWS
                    ? Option.some(Number(last.commit))
                    : Option.none();
                return [yield* reader.read(page), next] as const;
              }),
            ),
          ),
        rows: <K extends SessionRow['type']>(
          id: RunId,
          kinds: readonly K[],
          through = Number.MAX_SAFE_INTEGER,
        ) =>
          // cast: typedRows selects e.type from kinds, and the decoder
          // takes the type from that column even for a malformed payload.
          query(
            decodedRows(typedRows, [
              ...aggregateColumns(id),
              through,
              JSON.stringify(kinds),
            ]),
          ) as Effect.Effect<readonly RowOf<K>[], DatabaseReadFailed>,
        ...reader.reads,
        workspaceFiles: (id) =>
          query(
            Effect.map(
              exec(
                `SELECT t.paths FROM event e
                 CROSS JOIN tool_effect t ON t."commit" = e."commit"
                 WHERE e.aggregate = ${OPEN_RUN} AND e.type = 'tool.result'
                   AND t.paths IS NOT NULL`,
                aggregateColumns(id),
              ),
              (rows) =>
                Schema.decodeUnknownSync(RunWorkspaceFilesSchema)(
                  rows.flatMap(({ paths }) => editedPaths(paths)),
                ),
            ),
          ),
        reusable: (key, launcher, createdAt) =>
          query(
            Effect.gen(function* () {
              // Try scripts in reverse launch order, then their parent. A
              // key can recur on every retry. Decode only the last readable
              // result, never the output of each previous copy.
              const matches = yield* exec(
                `SELECT t."commit", s.logical_id AS id, s.start_commit AS start
                 FROM tool_effect t
                 CROSS JOIN event e ON e."commit" = t."commit" ${EVENT_JOINS}
                 WHERE t.reuse_key = ? AND s.kind = 'run' AND s.closed_by IS NULL
                   AND (s.logical_id = ? OR s.parent_id IS ${AGGREGATE})
                 ORDER BY s.start_commit DESC, e.seq DESC`,
                [key, launcher, ...aggregateColumns(launcher)],
              );
              for (const { commit, id, start } of matches) {
                if (createdAt(runIdOf(id)) !== start) continue;
                const [row] = yield* decodedRows(
                  `SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM} WHERE e."commit" = ?`,
                  [commit],
                );
                if (row?.type === 'tool.result') return row.payload;
              }
            }),
          ),
        facts: (id) =>
          query(
            Effect.map(
              decodedRows(READ_RUN_RECORD, [
                ...aggregateColumns(id),
                RECORD_TYPES,
              ]),
              // A run whose start has not committed has no record.
              (rows) => {
                const record = rows.reduce(recordAfter, NO_RUN_ROWS);
                return record.start === null ? null : record;
              },
            ),
          ),
        childRecords: (id, after, through) =>
          query(
            Effect.map(
              decodedRows(READ_CHILD_RECORDS, [
                ...aggregateColumns(id),
                after,
                through,
                RECORD_TYPES,
              ]),
              (rows) =>
                Array.from(
                  Map.groupBy(rows, (row) => row.aggregateId).values(),
                  (group) => group.reduce(recordAfter, NO_RUN_ROWS),
                ).filter((record) => record.start !== null),
            ),
          ),
        spend: (ranges) =>
          query(
            Effect.map(
              exec(
                `SELECT part.key AS part, m.usage FROM json_each(?) part
                 CROSS JOIN event endpoint ON endpoint."commit" = part.value ->> 1
                 CROSS JOIN event_sequence owner ON owner.id = endpoint.aggregate AND owner.closed_by IS NULL
                 CROSS JOIN event e INDEXED BY event_aggregate_type ON e.aggregate = endpoint.aggregate
                   AND e.type IN (SELECT value FROM json_each(?))
                   AND e.seq BETWEEN (part.value ->> 0) AND endpoint.seq
                 LEFT JOIN model_activity m ON m."commit" = e."commit"
                 WHERE m.usage IS NOT NULL OR e.seq = endpoint.seq
                 ORDER BY part.key, e.seq`,
                [JSON.stringify(ranges), SPEND_TYPES],
              ),
              (rows) => {
                const totals: (TokenUsageStats[] | undefined)[] = [];
                for (const { part, usage } of rows) {
                  const list = (totals[partNumber(part)] ??= []);
                  if (usage !== null) list.push(decodeStoredUsage(usage).usage);
                }
                return totals;
              },
            ),
          ),
        asking: (id) =>
          snapshot(
            Effect.gen(function* () {
              const aggregate = aggregateColumns(id);
              // An earlier message can be consumed after the last end.
              const [last] = yield* exec(
                `SELECT "commit" FROM event WHERE aggregate = ${AGGREGATE}
                 AND type = 'run.end' ORDER BY seq DESC LIMIT 1`,
                aggregate,
              );
              // A new run can reuse a deleted sender's id. It earns a report
              // only if work from that run was consumed in this activation.
              const senders = yield* exec(
                `SELECT f.sender ->> 0 AS name, MAX(f.sender ->> 1 = s.uid) AS current
                 FROM follow_up f LEFT JOIN event_sequence s
                   ON s.kind = 'run' AND s.logical_id = f.sender ->> 0
                     AND s.closed_by IS NULL
                 WHERE f.aggregate = ${AGGREGATE} AND f.sender IS NOT NULL AND f.consumed > ?
                 GROUP BY name ORDER BY MIN(f.consumed)`,
                [...aggregate, last?.commit ?? 0],
              );
              return {
                since: senders.map(({ name, current }) => ({
                  id: runIdOf(name),
                  current: current === 1,
                })),
                firstEnd: last === undefined,
              };
            }),
          ),
        inbox: (id) =>
          query(
            Effect.map(
              decodedRows(READ_INBOX, aggregateColumns(id)),
              (rows) => ({
                ...inputStatus(rows),
                followUps: rows.filter((row) => row.type === 'followup.queued'),
              }),
            ),
          ),
        delivery: (id, deliveryId, expectedStart) =>
          query(
            Effect.gen(function* () {
              const aggregate = aggregateColumns(id);
              if (expectedStart !== undefined) {
                const recipient = yield* execOne(
                  'SELECT start_commit FROM event_sequence WHERE kind = ? AND logical_id = ? AND closed_by IS NULL',
                  aggregate,
                );
                if (recipient?.start_commit !== expectedStart) return null;
              }
              const rows = yield* decodedRows(
                `${READ_INPUT_STATUS} ORDER BY "commit"`,
                aggregate,
              );
              const prior =
                deliveryId === undefined
                  ? undefined
                  : yield* execOne(
                      `SELECT 1 FROM follow_up WHERE aggregate = ${AGGREGATE} AND id = ?`,
                      [...aggregate, deliveryId],
                    );
              return {
                ...inputStatus(rows),
                delivered: prior !== undefined,
              };
            }),
          ),
        last: (id, type, through = Number.MAX_SAFE_INTEGER) =>
          query(
            Effect.gen(function* () {
              const [statement, kind] =
                type === 'binding'
                  ? [READ_BINDING, 'run.config']
                  : [READ_LAST, type];
              let at = through;
              for (;;) {
                const rows = yield* exec(statement, [
                  ...aggregateColumns(id),
                  kind,
                  at,
                ]);
                const [last] = rows;
                if (!last) return null;
                const [event] = yield* reader.read(rows);
                if (event) return event;
                at = Schema.decodeUnknownSync(EventSeqSchema)(last.seq) - 1;
              }
            }),
          ),
        lifecycle: (id, at) =>
          query(
            Effect.map(
              decodedRows(lifecycle, [...aggregateColumns(id), at]),
              ([first, second]) => {
                const activation =
                  first?.type === 'run.activate' && first.commit <= at
                    ? first
                    : null;
                const next = activation ? second : first;
                return {
                  activation,
                  next:
                    next?.type === 'run.end' || next?.type === 'run.activate'
                      ? next
                      : null,
                };
              },
            ),
          ),
        display: (id) =>
          query(readByRun([{ id, fromSeq: 1 }], DISPLAY_READ_TYPES, 0)),
        ...conversationReads(store, reader, upkeep.repair),
        transcripts: (subscriptions, after, through) =>
          query(
            readByRun(subscriptions, TRANSCRIPT_READ_TYPES, after, through),
          ),
        descendants: (id, candidates) =>
          query(
            Effect.map(
              exec(READ_DESCENDANTS, [
                ...aggregateColumns(id),
                aggregateList(candidates),
              ]),
              (rows) => rows.map(({ runId }) => runIdOf(runId)),
            ),
          ),
      };
      // Bytes restored by a later write stay deferred for this connection.
      // A session borrowing it again must still advertise the old revision.
      const source = yield* execOne(
        'SELECT history_id AS historyId, revision FROM history_revision',
      ).pipe(mapDatabaseFailure(openFailed));
      return {
        reads,
        ...Schema.decodeUnknownSync(
          Schema.Struct({
            historyId: Schema.NonEmptyString,
            revision: Schema.NonEmptyString,
          }),
        )(source),
        currentCommit: query(currentCommit),
        displayRows: (rows) => rows.flatMap(shown),
        readDisplay: (fromCommit, top, deleted) =>
          Stream.suspend(() => {
            const removals = new Map<number, SessionRow>();
            for (const row of deleted) {
              if (row.commit > fromCommit && row.commit <= top)
                removals.set(row.commit, row);
            }
            return Stream.paginate(fromCommit, (from) =>
              snapshot(
                Effect.gen(function* () {
                  const end = yield* top - from > PAGE_ROWS
                    ? execOne(DISPLAY_PAGE_END, [from, top])
                    : Effect.undefined;
                  const through = Number(end?.through ?? top);
                  const rows = yield* decodedRows(BY_TYPE, [
                    from,
                    through,
                    DISPLAY_READ_TYPES,
                  ]);
                  // No new marker can enter this interval. Keep the later
                  // ones once in case they are collected between pages.
                  if (from === fromCommit && through < top)
                    for (const row of yield* decodedRows(
                      `${pendingDeletions} AND e."commit" > ? AND e."commit" <= ?`,
                      [through, top],
                    ))
                      removals.set(row.commit, row);
                  const missing: SessionRow[] = [];
                  if (removals.size) {
                    for (const row of rows)
                      if (row.type === 'run.removed')
                        removals.delete(row.commit);
                    for (const [commit, row] of removals) {
                      if (commit > through) continue;
                      removals.delete(commit);
                      missing.push(row);
                    }
                  }
                  const page = missing.length
                    ? [...rows, ...missing].sort((a, b) => a.commit - b.commit)
                    : rows;
                  return [
                    [{ rows: page.flatMap(shown), through }],
                    through < top ? Option.some(through) : Option.none(),
                  ] as const;
                }),
              ),
            );
          }),
        readProjectRuns: ({ prefix, limit }) =>
          snapshot(
            Effect.gen(function* () {
              // Run ids are ASCII. A literal range on (kind, logical_id)
              // preserves case and gives punctuation no pattern meaning.
              // An unreadable start lists without a parent. Once enough
              // roots precede a start, even this case cannot change the list.
              const starts = yield* exec(
                `WITH candidates AS (
                   SELECT s.start_commit,
                     count(*) FILTER (WHERE s.parent_id IS NULL) OVER (
                       ORDER BY e.at DESC, e."commit" DESC
                       ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
                     ) AS newer
                   FROM event_sequence s
                   CROSS JOIN event e ON e."commit" = s.start_commit
                   WHERE s.kind = 'run' AND s.logical_id >= ? AND s.logical_id < ?
                     AND s.closed_by IS NULL
                 )
                 SELECT ${EVENT_COLUMNS} FROM candidates c
                 CROSS JOIN event e ON e."commit" = c.start_commit ${EVENT_JOINS}
                 WHERE c.newer < ? ORDER BY e."commit"`,
                [prefix, `${prefix}\uffff`, limit],
              ).pipe(Effect.flatMap(reader.readListed));
              const roots = starts.filter(
                (row) => row.type === 'run.start' && row.parent === null,
              );
              if (!roots.length) return [];
              const details = yield* exec(
                `SELECT ${EVENT_COLUMNS} FROM ${LISTED}
                 WHERE l.aggregate IN (${AGGREGATE_LIST})
                   AND e.type IN ('run.description','run.activate','run.position','run.end')
                 ORDER BY e."commit"`,
                [aggregateList(roots.map((row) => row.aggregateId))],
              ).pipe(Effect.flatMap(reader.readListed));
              return [...roots, ...details].filter(isDisplayRow);
            }),
          ),
        readReplay: ({ cursor, aggregates }, previous, sample) =>
          snapshot(
            Effect.gen(function* () {
              const after = previous ?? cursor;
              const listing = (yield* exec(READ_LISTING, [after]).pipe(
                Effect.flatMap(reader.readListed),
              )).filter(isDisplayRow);
              // A new start invalidates the previous run's transcript
              // position, even if its deletion has already been collected.
              let subscriptions = aggregates;
              if (after > 0 && aggregates.some(({ fromSeq }) => fromSeq > 0)) {
                const selected = new Map(
                  aggregates.map((item) => [item.id, item]),
                );
                for (const { type, aggregateId, commit } of listing)
                  if (
                    type === 'run.start' &&
                    commit > cursor &&
                    selected.has(aggregateId)
                  )
                    selected.set(aggregateId, { id: aggregateId, fromSeq: 0 });
                subscriptions = [...selected.values()];
              }
              return {
                state: sample(),
                subscriptions,
                listing,
                aggregateRows: yield* readByRun(
                  subscriptions,
                  TRANSCRIPT_READ_TYPES,
                  previous ?? 0,
                ),
              };
            }),
          ),
        values: yield* currentValues(store),
        aggregateState: (ids) => query(readState(ids)),
        runRemoval: (id, expectedStartCommit) =>
          transaction(
            Effect.gen(function* () {
              const [target] = yield* readState([id]);
              if (target === undefined || target.closed)
                return yield* new DatabaseAggregateClosed({ aggregateId: id });
              if (target.startCommit !== expectedStartCommit)
                return yield* new RunChanged({ aggregateId: id });
              return yield* appendRows(
                [prepareEventDraft({ type: 'run.removed', aggregateId: id })],
                yield* Clock.currentTimeMillis,
              );
            }),
            (cause) =>
              cause instanceof DatabaseAggregateClosed ||
              cause instanceof RunChanged
                ? cause
                : writeFailed(cause),
          ),
        deletions: {
          pending: () =>
            query(decodedRows(`${pendingDeletions} ORDER BY e."commit"`, [])),
          collect: Effect.fn('collect')(function* (removal, cleanup) {
            const columns = aggregateColumns(removal.aggregateId);
            // Already collected: the open's pass and the collector can both
            // hold a marker.
            if (
              (yield* query(
                execOne(closedBy, [...columns, removal.commit]),
              )) === undefined
            )
              return;
            // Filesystem promises cannot be undone by fiber interruption.
            yield* cleanup(removal.runIds).pipe(Effect.uninterruptible);
            yield* transact(exec(collectClosed, [...columns, removal.commit]));
            yield* reclaimFreePages(sql, path);
          }),
        },
        job: (body) =>
          own(Effect.provideService(body, InPublisherJob, true)).pipe(
            // SQLite's own failures, a failed cleanup the client raises as a
            // defect included, are the write's; the body's leave typed.
            Effect.catchIf(isSqlError, (e) => Effect.fail(writeFailed(e))),
            Effect.catchDefect((d) =>
              isSqlError(d) ? Effect.fail(writeFailed(d)) : Effect.die(d),
            ),
          ),
        appendAll: Effect.fn('Database.appendAll')(function* (input) {
          if (input.length === 0) return [];
          // Validate before BEGIN IMMEDIATE. The batch shares one clock. Drafts
          // are typed and plugin facts were checked at their call
          // (`checkOwnFacts`), so a draft that fails here is a defect.
          const prepared = input.map(prepareEventDraft);
          const at = yield* Clock.currentTimeMillis;
          return yield* transact(appendRows(prepared, at));
        }),
      };
    }),
  ).pipe(Layer.provide(Reactivity.layer));

/** Whether another process has the store open (its exclusive lock is
 *  refused), or the file is no SQLite store at all (NOTADB, CORRUPT). */
export const storeOpenElsewhere = (filename: string) =>
  Effect.scoped(
    Effect.flatMap(
      SqliteClient.make({ filename, disableWAL: true, busyTimeout: 0 }),
      (sql) =>
        Effect.andThen(
          sql.unsafe('PRAGMA locking_mode = EXCLUSIVE'),
          sql.unsafe('BEGIN EXCLUSIVE'),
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
