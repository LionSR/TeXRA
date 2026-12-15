/**
 * The root-scoped event store contract; SQLite and its lifetime belong to
 * the controller layer. Each storage error has one outcome (README
 * "Storage failures"):
 * - `DatabaseOpenFailed`: the session does not open.
 * - `DatabaseReadFailed`: the call that read fails. A row this build cannot
 *   read is no failure: the reader skips it, and its run reads from the rest.
 * - `DatabaseWriteFailed`: nothing written; a run ends (`findStorageWriteError`).
 * - `DatabaseAggregateClosed`, never wrapped: a batch named a closed
 *   aggregate; nothing written.
 * - `RunChanged`, never wrapped: a run's removal named a lifetime that has
 *   since ended; nothing written.
 * A row or draft that breaks the store's own protocol is a defect, never one
 * of these.
 */
import { Context, type Effect, type RcMap, Schema, type Stream } from 'effect';
import { RunIdSchema, PositiveIntSchema } from '@shared/schemas';
import type {
  RunId,
  RunEnd,
  RunRecord,
  CommitOrdinal,
  DisplayRow,
  SessionRow,
  SessionRowDraft,
  TranscriptSubscription,
  TokenUsageStats,
  ToolResultPayload,
} from '@shared/schemas';
import { toErrorMessage } from '@utils/errors/errorMessage';
import type { WithBlobs } from './historyTurns';
import type { AskedBy } from './runRowReads';
import type { DeliveryState, InboxState, RunRows } from './runRowsShape';
import type { ValueFamily, ValuesChange } from './valueFamily';

/** Current CLI history rows, ordered oldest first. */
export const InputHistoryRecordSchema = Schema.Struct({
  at: Schema.Number,
  value: Schema.String,
});
/** One line a person sent, and when, as the global store's input history
 *  keeps it. */
export type InputHistoryRecord = typeof InputHistoryRecordSchema.Type;
/** The most input-history records the global store keeps: an append past
 *  it removes the oldest. */
export const INPUT_HISTORY_LIMIT = 1000;

/** Select top-level runs by the beginning of their id, newest first. */
export interface ProjectRunQuery {
  /** A case-sensitive literal prefix. Omit for all ids. */
  readonly prefix?: string;
  /** Keep this many entries, including every live match even if there are more. */
  readonly limit?: number;
}

/** The current existence of an aggregate, independent of its rows' writers. */
export const AggregateStateSchema = Schema.Struct({
  aggregateId: RunIdSchema,
  /** The incarnation's durable identity, minted with its first row. */
  uid: Schema.String.check(Schema.isUUID()),
  closed: Schema.BooleanFromBit,
  parentId: Schema.NullOr(RunIdSchema),
  startCommit: Schema.NullOr(PositiveIntSchema),
});
export type AggregateState = typeof AggregateStateSchema.Type;

/** A store failure's fields, and its text: a `SqlError`'s message and the
 *  SQLite error that says why (`database is locked`), its reason's cause,
 *  which `toErrorMessage` reads. */
const storeFailure = { path: Schema.String, cause: Schema.Defect() };

/** The database could not be opened, or its schema could not be applied. */
export class DatabaseOpenFailed extends Schema.TaggedError<DatabaseOpenFailed>()(
  'DatabaseOpenFailed',
  storeFailure,
) {
  override readonly message = toErrorMessage(this.cause);
}

/** A batch was rejected whole: no member or sequence moved. */
export class DatabaseWriteFailed extends Schema.TaggedError<DatabaseWriteFailed>()(
  'DatabaseWriteFailed',
  storeFailure,
) {
  override readonly message = toErrorMessage(this.cause);
}

/** A batch member targets an aggregate that is closed (deleted) or was
 *  never created; nothing was written. The store's protocol, not the disk,
 *  so it is never wrapped in `DatabaseWriteFailed`. */
export class DatabaseAggregateClosed extends Schema.TaggedError<DatabaseAggregateClosed>()(
  'DatabaseAggregateClosed',
  { aggregateId: RunIdSchema },
) {
  override readonly message = `${this.aggregateId} is closed; nothing was written.`;
}

/** A run's removal found a later lifetime of the run than the one its
 *  request read (it ended and started again since); nothing was written. */
export class RunChanged extends Schema.TaggedError<RunChanged>()('RunChanged', {
  aggregateId: RunIdSchema,
}) {
  override readonly message = `${this.aggregateId} changed since its removal was asked for; nothing was written.`;
}

/** A query failed or encountered an invalid persisted row. */
export class DatabaseReadFailed extends Schema.TaggedError<DatabaseReadFailed>()(
  'DatabaseReadFailed',
  storeFailure,
) {
  override readonly message = toErrorMessage(this.cause);
}

/** The strings a blob read returns, by digest: total over the digests it
 *  was asked for, and a defect for any other. */
export type StoredBlobs = (digest: string) => string;

/**
 * What opening a store moved aside, whole (never read again): a file SQLite
 * reports damaged or not a database. Null when nothing was moved. The one
 * fact a host presents about it. */
export interface SessionStoreMovedAside {
  readonly path: string;
  readonly aside: string;
}

/**
 * A root's current values (`current_value`): one row per family and key,
 * replaced in place, outside the event history, so an event-format bump
 * leaves them. Every write is one `BEGIN IMMEDIATE`;
 * a value decodes with its family's schema where it is read, and a row that
 * no longer decodes fails that read.
 */
export interface CurrentValues {
  readonly get: <T>(
    family: ValueFamily<T>,
    key: string,
  ) => Effect.Effect<T | undefined, DatabaseReadFailed>;
  /**
   * Change the values of `keys` from the ones read under the write lock:
   * `change` answers with its result and the next value of every key, with
   * its result alone to write nothing, or refuses and nothing is written. A
   * next value of `undefined` deletes the row.
   */
  readonly modify: <T, K extends string, A, E = never>(
    family: ValueFamily<T>,
    keys: readonly K[],
    change: ValuesChange<K, T | undefined, A, E>,
  ) => Effect.Effect<A, E | DatabaseWriteFailed>;
  /** Every row of a family, latest write first. */
  readonly list: <T>(
    family: ValueFamily<T>,
  ) => Effect.Effect<
    readonly { readonly key: string; readonly value: T }[],
    DatabaseReadFailed
  >;
  /**
   * Emits as subscribed, then after each value write, by this process or
   * (on the global store) another, that changed one of `keys`' values. A
   * read of them that fails is logged and retried for about a minute, then
   * emits as a change would: no change is missed, and the reader's own read
   * meets the failure.
   */
  readonly changes: (
    family: Pick<ValueFamily<unknown>, 'name'>,
    keys: readonly string[],
  ) => Stream.Stream<void>;
}

/** A root's session is already open over the other store (persistent or
 *  in memory), which it keeps: an open asking for the other is refused. */
export class SessionOptionsConflict extends Schema.TaggedError<SessionOptionsConflict>()(
  'SessionOptionsConflict',
  { storage: Schema.String, message: Schema.String },
) {}

/** Why a session's root could not be opened: its database or its reads
 *  failed, or it is open over the other store. */
export type SessionOpenError =
  | DatabaseOpenFailed
  | DatabaseReadFailed
  | SessionOptionsConflict;

/** A read of committed events. */
type EventsRead = Effect.Effect<readonly SessionRow[], DatabaseReadFailed>;

export class Database extends Context.Service<
  Database,
  {
    /** Set when this open moved a damaged store aside. */
    readonly movedAside: SessionStoreMovedAside | null;
    /**
     * Append an ordered batch across aggregates, whole or not at all, in
     * the caller's {@link job} or its own transaction; `seq` and `commit`
     * follow batch order and the writer is this process. A closed target
     * refuses the batch as `DatabaseAggregateClosed`; any other rollback is
     * `DatabaseWriteFailed`.
     */
    readonly appendAll: (
      drafts: readonly WithBlobs<SessionRowDraft>[],
    ) => Effect.Effect<
      readonly SessionRow[],
      DatabaseAggregateClosed | DatabaseWriteFailed
    >;
    /** Run `body` as one write transaction, whole or not at all. It holds
     *  the write lock, so `body` is database-only. */
    readonly job: <A, E>(
      body: Effect.Effect<A, E>,
    ) => Effect.Effect<A, E | DatabaseWriteFailed>;
    /** SQLite's committed high-water mark. */
    readonly currentCommit: Effect.Effect<CommitOrdinal, DatabaseReadFailed>;
    /** The display rows a committed batch shows, as a display read of the
     *  same commits returns them (its display rows, each call row as its
     *  tool card, each priced row's `usage` row), from the rows in memory. */
    readonly displayRows: (
      rows: readonly SessionRow[],
    ) => readonly DisplayRow[];
    /** The display rows from `fromCommit`, their kinds selected in SQL (a
     *  tail decodes no private row but the ones it shows something of: a
     *  call's rows as its tool card, a priced row as its `usage` row), a
     *  page at a time; each page is its own snapshot, so a deletion marker
     *  a page saw is delivered regardless. */
    readonly readDisplay: (
      fromCommit: CommitOrdinal,
    ) => Stream.Stream<DisplayRow, DatabaseReadFailed>;
    /** Rows that issue or update model and tool calls across all runs,
     *  in commit order, after `from` and through `through`. */
    readonly readCalls: (
      from: CommitOrdinal,
      through: CommitOrdinal,
    ) => Stream.Stream<SessionRow, DatabaseReadFailed>;
    /** The starts, titles and status rows for this project's matching roots. */
    readonly readProjectRuns: (
      query: Required<ProjectRunQuery>,
    ) => Effect.Effect<readonly DisplayRow[], DatabaseReadFailed>;
    /** A replay from one snapshot. The listing is in commit order, the
     *  transcripts in subscription order and then by sequence. */
    readonly readReplay: (
      subscriptions: readonly TranscriptSubscription[],
    ) => Effect.Effect<
      {
        readonly listing: readonly DisplayRow[];
        readonly aggregateRows: readonly DisplayRow[];
      },
      DatabaseReadFailed
    >;
    /** The strings under `digests`: media bytes a history names by address. */
    readonly readBlobs: (
      digests: readonly string[],
    ) => Effect.Effect<StoredBlobs, DatabaseReadFailed>;
    /** The paths each finished call edited, in order of first edit. */
    readonly readWorkspaceFiles: (
      id: RunId,
    ) => Effect.Effect<readonly string[], DatabaseReadFailed>;
    /** The last call with this reuse key in the script's scope. */
    readonly readReusable: (
      ids: readonly RunId[],
      key: string,
    ) => Effect.Effect<ToolResultPayload | undefined, DatabaseReadFailed>;
    /** The complete config for the listed launch, absent after deletion. */
    readonly readConfig: (
      row: Extract<SessionRow, { type: 'run.config' }>,
    ) => Effect.Effect<RunRecord | null, DatabaseReadFailed>;
    /** The complete result of the given end, absent after deletion. */
    readonly readResult: (
      end: Extract<SessionRow, { type: 'run.end' }>,
    ) => Effect.Effect<RunEnd | null, DatabaseReadFailed>;
    /** Charges for responses and summaries in this inclusive sequence range.
     *  The run's record holds its model-generated title and its charge. */
    readonly readSpend: (
      id: RunId,
      fromSeq: number,
      through: number,
    ) => Effect.Effect<TokenUsageStats[], DatabaseReadFailed>;
    /** The senders whose work the run took, now and at its last end. */
    readonly readAsking: (
      id: RunId,
    ) => Effect.Effect<AskedBy, DatabaseReadFailed>;
    /** A run's pending messages and the lifecycle that governs them, from
     *  the listing in the reader's transaction. */
    readonly readInbox: (
      id: RunId,
    ) => Effect.Effect<InboxState, DatabaseReadFailed>;
    /** Whether the sender already delivered this message, in the same
     *  transaction that would queue it. */
    readonly readDelivery: (
      id: RunId,
      deliveryId: string | undefined,
    ) => Effect.Effect<DeliveryState, DatabaseReadFailed>;
    /** Latest readable row through a fork's cut, or through the current
     *  head. A binding is a run.config with an explicit backend. */
    readonly readLast: (
      id: RunId,
      type: 'run.report' | 'tools.offered' | 'run.config' | 'binding',
      through?: number,
    ) => Effect.Effect<SessionRow | null, DatabaseReadFailed>;
    /** One open run's record (`recordAfter` over the newest row of each
     *  record kind, which the listing indexes), null for a run never
     *  started or removed. An unreadable row is skipped. */
    readonly readRunRecord: (
      id: RunId,
    ) => Effect.Effect<RunRows | null, DatabaseReadFailed>;
    /** The activation at or before `at` and the next lifecycle boundary,
     *  if one exists. A later activation can follow a missing end. */
    readonly readLifecycle: (
      id: RunId,
      at: CommitOrdinal,
    ) => Effect.Effect<
      {
        readonly activation: RunRows['activation'];
        readonly next: RunRows['end'] | RunRows['activation'];
      },
      DatabaseReadFailed
    >;
    /** The root's current values: application state, not history. */
    readonly values: CurrentValues;
    /** One aggregate's rows of `types` in sequence order. A fork's cut
     *  (`toSeq`) limits the read to the rows it inherits. */
    readonly readAggregate: (
      id: RunId,
      types: readonly SessionRow['type'][],
      toSeq?: number,
    ) => Effect.Effect<readonly SessionRow[], DatabaseReadFailed>;
    /** One run's whole display history, including its listing rows. */
    readonly readDisplayAggregate: (
      id: RunId,
    ) => Effect.Effect<readonly DisplayRow[], DatabaseReadFailed>;
    /** Transcript events and lifecycle boundaries through the given commit,
     *  in subscription order and then by sequence. */
    readonly readTranscripts: (
      subscriptions: readonly TranscriptSubscription[],
      through: CommitOrdinal,
    ) => Effect.Effect<readonly DisplayRow[], DatabaseReadFailed>;
    /** The job that removes a run tree (`SessionEvents.removeRun`): reread
     *  it, refuse one already closed (`DatabaseAggregateClosed`) or started
     *  again since `expectedStartCommit` (`RunChanged`), append the deletion
     *  marker. */
    readonly runRemoval: (
      id: RunId,
      expectedStartCommit: CommitOrdinal,
    ) => Effect.Effect<
      readonly SessionRow[],
      DatabaseAggregateClosed | RunChanged | DatabaseWriteFailed
    >;
    /** The deletion markers not collected yet, and one's collection: `cleanup`
     *  removes its run directories, then its closed aggregate, dependents, rows
     *  and orphaned blobs go; a failed cleanup keeps it for the next pass. */
    readonly deletions: {
      readonly pending: () => EventsRead;
      readonly collect: (
        removal: Extract<SessionRow, { type: 'run.removed' }>,
        cleanup: (runIds: readonly RunId[]) => Effect.Effect<void, Error>,
      ) => Effect.Effect<void, Error>;
    };
    /** A gap in a subscription: listing changes and the display rows of
     *  the named runs, in commit order. */
    readonly readInputBatch: (
      ids: readonly RunId[],
      fromCommit: CommitOrdinal,
      throughCommit: CommitOrdinal,
    ) => Effect.Effect<readonly DisplayRow[], DatabaseReadFailed>;
    /** The candidates under this run in the stored tree, in candidate
     *  order. The root itself is excluded. */
    readonly readDescendants: (
      id: RunId,
      candidates: readonly RunId[],
    ) => Effect.Effect<readonly RunId[], DatabaseReadFailed>;
    readonly aggregateState: (
      ids: readonly RunId[],
    ) => Effect.Effect<readonly AggregateState[], DatabaseReadFailed>;
  }
>()('@texra-ai/worldline/session/Database') {}

/** The process's one handle on the global storage root, held for the process
 *  runtime's life: every application record of that root (settings, the
 *  update check, input history, remembered projects) goes through
 *  it, so its `data_version` poll is forked once and no single-row read opens
 *  a connection. Current values and input history only: no event rows. */
export class GlobalDatabase extends Context.Service<
  GlobalDatabase,
  {
    /** The bounded CLI input rows, oldest first, and a new last one. */
    readonly inputHistory: {
      readonly read: Effect.Effect<
        readonly InputHistoryRecord[],
        DatabaseReadFailed
      >;
      readonly append: (
        record: InputHistoryRecord,
      ) => Effect.Effect<void, DatabaseWriteFailed>;
    };
    /** The root's current values: application state, not history. */
    readonly values: CurrentValues;
  }
>()('@texra-ai/worldline/session/GlobalDatabase') {}

/** Persistent project connections, retained by project and session scopes
 *  until the last borrower releases one (never an ephemeral in-memory one). */
export class ProjectDatabases extends Context.Service<
  ProjectDatabases,
  RcMap.RcMap<string, Database['Service'], DatabaseOpenFailed>
>()('@texra-ai/worldline/session/ProjectDatabases') {}
