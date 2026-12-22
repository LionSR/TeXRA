/**
 * The root-scoped event store contract; SQLite and its lifetime belong to
 * the controller layer. Each storage error has one outcome:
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
  ExportNode,
  FinishedToolResult,
  ScriptCallOutcome,
  ScriptCallPayload,
  SessionRow,
  SessionRowDraft,
  SessionSubscription,
  TranscriptSubscription,
  TokenUsageStats,
  ToolFact,
  ToolResultPayload,
} from '@shared/schemas';
import { toErrorMessage } from '@utils/errors/errorMessage';
import type { WithBlobs } from './historyTurns';
import type { SessionBatch } from './sessionEvents';
import type { ProjectRunQuery } from './sessionView';
import type {
  ConversationExcerpt,
  MessagePageQuerySchema,
  MessagePageSchema,
} from './storeReads';
import type { AskedBy } from './runRowReads';
import type { DeliveryState, InboxState, RowOf, RunRows } from './runRowsShape';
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

/** The current existence of an aggregate, independent of its rows' writers. */
export const AggregateStateSchema = Schema.Struct({
  aggregateId: RunIdSchema,
  /** The incarnation's durable identity, minted with its first row. */
  uid: Schema.String.check(Schema.isUUID()),
  closed: Schema.BooleanFromBit,
  parentId: Schema.NullOr(RunIdSchema),
  startCommit: Schema.NullOr(PositiveIntSchema),
});
type AggregateState = typeof AggregateStateSchema.Type;

/** A store failure's fields, and its text: a `SqlError`'s message and the
 *  SQLite error that says why (`database is locked`), its reason's cause,
 *  which `toErrorMessage` reads. */
const storeFailure = { path: Schema.String, cause: Schema.Defect() };

/** The database could not be opened, or its schema could not be applied. */
export class DatabaseOpenFailed extends Schema.TaggedError<DatabaseOpenFailed>()(
  'DatabaseOpenFailed',
  {
    ...storeFailure,
    /** Another process has the store open; nothing is wrong with it. */
    held: Schema.optionalKey(Schema.Literal(true)),
  },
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

type Read<A> = Effect.Effect<A, DatabaseReadFailed>;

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
  { message: Schema.String },
) {}

/** Why a session's root could not be opened: its database or its reads
 *  failed, or it is open over the other store. */
export type SessionOpenError =
  | DatabaseOpenFailed
  | DatabaseReadFailed
  | SessionOptionsConflict;

/** A script's visible call in issue order, with its latest outcome.
 *  Unfinished calls are running or interrupted according to the run. */
export type ScriptCallCard = Pick<
  ScriptCallPayload,
  'seq' | 'toolName' | 'section'
> &
  ScriptCallOutcome;

/** A page's place in the complete conversation. A request past the
 *  last message returns an empty page at the end. */
export interface ConversationPage {
  readonly count: number;
  readonly offset: number;
  readonly messages: readonly ExportNode[];
}

/** Reads shared by the database and the session log. Transactions, replay
 *  and reading uncommitted records belong to the database alone. */
export interface RunReads {
  /** Set when this open moved a damaged store aside. */
  readonly movedAside: SessionStoreMovedAside | null;
  /** The tool on a child's launching card and the response that issued
   *  it. A script call belongs to the response that issued the script. */
  readonly launchingCall: (start: RowOf<'run.start'>) => Read<{
    readonly toolName: string;
    readonly seq: number;
  } | null>;
  /** A background script's own result, the cards it opened and the files
   *  its children returned, in first occurrence order. */
  readonly scriptCalls: (id: RunId) => Read<{
    readonly script: FinishedToolResult | undefined;
    readonly calls: readonly ScriptCallCard[];
    readonly files: readonly string[];
  }>;
  /** What the history query lists: rows that issue or update model and tool
   *  calls and rows that queue or take messages, across all runs, in commit
   *  order, after `from` and through `through`. */
  readonly queryRows: (
    from: CommitOrdinal,
    through: CommitOrdinal,
  ) => Stream.Stream<SessionRow, DatabaseReadFailed>;
  /** The selected kinds of a run's rows, in sequence order, up to and
   *  including `through`. Launches and ends omit the bodies available via
   *  `config` and `result`. */
  readonly rows: <K extends SessionRow['type']>(
    id: RunId,
    kinds: readonly K[],
    through?: number,
  ) => Read<readonly RowOf<K>[]>;
  /** The strings under `digests`, inflated and verified. A missing or
   *  unreadable blob fails the read. */
  readonly blobs: (digests: readonly string[]) => Read<StoredBlobs>;
  /** The sorted, distinct paths edited by a run that has not been removed. */
  readonly workspaceFiles: (id: RunId) => Read<readonly string[]>;
  /** The last matching result of the launcher or one of its scripts. The
   *  caller supplies the start commit of each run in its scope. */
  readonly reusable: (
    key: string,
    launcher: RunId,
    createdAt: (id: RunId) => CommitOrdinal | undefined,
  ) => Read<ToolResultPayload | undefined>;
  /** The complete config for the listed launch, absent after deletion. */
  readonly config: (row: RowOf<'run.config'>) => Read<RunRecord | null>;
  /** The complete result of the given end, absent after deletion. */
  readonly result: (end: RowOf<'run.end'>) => Read<RunEnd | null>;
  /** The record of an open run, from the latest rows of each record kind. */
  readonly facts: (id: RunId) => Read<RunRows | null>;
  /** Each registered kind's value at this sequence, if its plugin can
   *  read that value. A later unreadable version supersedes an earlier one. */
  readonly pluginFactsAt: (
    id: RunId,
    through: number,
  ) => Read<readonly ToolFact[]>;
  /** Children started during this activation, newest first. */
  readonly childRecords: (
    parent: RunId,
    after: CommitOrdinal,
    through: CommitOrdinal,
  ) => Read<readonly RunRows[]>;
  /** Charges in order for each activation. Its end commit identifies the
   *  same run even if a later launch reuses its id. A removed run has no
   *  entry, an activation with no charges an empty array. */
  readonly spend: (
    ranges: readonly (readonly [fromSeq: number, endCommit: CommitOrdinal])[],
  ) => Read<(TokenUsageStats[] | undefined)[]>;
  /** The senders whose work the next end reports. */
  readonly asking: (id: RunId) => Read<AskedBy>;
  /** A run's pending messages and the lifecycle that governs them, from
   *  the listing in the reader's transaction. */
  readonly inbox: (id: RunId) => Read<InboxState>;
  /** Whether the sender already delivered this message, in the same
   *  transaction that would queue it. Null if the selected run is gone. */
  readonly delivery: (
    id: RunId,
    deliveryId: string | undefined,
    expectedStart: CommitOrdinal | undefined,
  ) => Read<DeliveryState | null>;
  /** Latest readable row through a fork's cut, or through the current
   *  head. A binding is a run.config with an explicit backend. */
  readonly last: (
    id: RunId,
    type: 'run.report' | 'tools.offered' | 'run.config' | 'binding',
    through?: number,
  ) => Read<SessionRow | null>;
  /** The activation at or before `at` and the next lifecycle boundary,
   *  if one exists. A later activation can follow a missing end. */
  readonly lifecycle: (
    id: RunId,
    at: CommitOrdinal,
  ) => Read<{
    readonly activation: RunRows['activation'];
    readonly next: RunRows['end'] | RunRows['activation'];
  }>;
  /** One run's whole display history, including its listing rows. */
  readonly display: (id: RunId) => Read<readonly DisplayRow[]>;
  /** The ordered conversation, or a requested page with its full count. */
  readonly conversation: (
    id: RunId,
    selection: 'all' | { readonly offset: number; readonly limit: number },
  ) => Read<ConversationPage>;
  /** A page of display text. Provider reasoning has no position here. */
  readonly readMessages: (
    id: RunId,
    query: typeof MessagePageQuerySchema.Type,
  ) => Read<typeof MessagePageSchema.Type>;
  /** A numbered excerpt, counting hidden parts in the original sequence. */
  readonly conversationPreview: (id: RunId) => Read<ConversationExcerpt | null>;
  /** The most recent nonempty answer, without numbering. */
  readonly latestReply: (id: RunId) => Read<string | null>;
  /** Transcript events and lifecycle boundaries through a commit, from the
   *  requested sequences on a first read or after a previous commit. */
  readonly transcripts: (
    subscriptions: readonly TranscriptSubscription[],
    after: CommitOrdinal,
    through: CommitOrdinal,
  ) => Read<readonly DisplayRow[]>;
  /** The candidates under this run in the stored tree, in candidate
   *  order. The root itself is excluded. */
  readonly descendants: (
    id: RunId,
    candidates: readonly RunId[],
  ) => Read<readonly RunId[]>;
}

export class Database extends Context.Service<
  Database,
  {
    readonly reads: RunReads;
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
    readonly currentCommit: Read<CommitOrdinal>;
    /** Stable across reopens and repairs of this database. */
    readonly historyId: string;
    /** Identifies the history visible when this database was opened. */
    readonly revision: string;
    /** The display rows a committed batch shows, as a display read of the
     *  same commits returns them (its display rows, each call row as its
     *  tool card, each priced row's `usage` row), from the rows in memory. */
    readonly displayRows: (
      rows: readonly SessionRow[],
    ) => readonly DisplayRow[];
    /** Display rows in (fromCommit, through], one snapshot per page.
     * Each page reports the last commit examined even when the interval
     * contained only private rows or rows already collected. Include the
     * deletions observed by this reader while it was behind. */
    readonly readDisplay: (
      fromCommit: CommitOrdinal,
      through: CommitOrdinal,
      deleted: readonly RowOf<'run.removed'>[],
    ) => Stream.Stream<SessionBatch<DisplayRow>, DatabaseReadFailed>;
    /** The starts, titles, status rows and unread messages of this
     *  project's matching roots. */
    readonly readProjectRuns: (
      query: Required<ProjectRunQuery>,
    ) => Read<readonly DisplayRow[]>;
    /** The listing and selected transcripts from one snapshot. Positions
     *  belong to the run at the subscription's cursor. A continuing reader
     *  has already received the selected transcripts through `previous`. */
    readonly readReplay: <State>(
      subscription: SessionSubscription,
      previous: CommitOrdinal | undefined,
      /** Capture the publisher's state under the same lock as the rows. */
      sample: () => State,
    ) => Read<{
      readonly state: State;
      readonly subscriptions: readonly TranscriptSubscription[];
      readonly listing: readonly DisplayRow[];
      readonly aggregateRows: readonly DisplayRow[];
    }>;
    /** The root's current values: application state, not history. */
    readonly values: CurrentValues;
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
      readonly pending: () => Read<readonly SessionRow[]>;
      readonly collect: (
        removal: Extract<SessionRow, { type: 'run.removed' }>,
        cleanup: (runIds: readonly RunId[]) => Effect.Effect<void, Error>,
      ) => Effect.Effect<void, Error>;
    };
    readonly aggregateState: (
      ids: readonly RunId[],
    ) => Read<readonly AggregateState[]>;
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
    /** Set when this open moved a damaged store aside. */
    readonly movedAside: SessionStoreMovedAside | null;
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
