/**
 * The runtime event layer: the publisher, what it publishes as each job
 * commits, what it holds that no row says (the text its runs stream between
 * those commits, and what this process knows of its runs), and the
 * exhaustive event readers, including the NDJSON projection. Renderers read
 * the session view, which reads that state and the rows in one step.
 */
import {
  Context,
  type Effect,
  type Scope,
  type Stream,
  type SubscriptionRef,
} from 'effect';

import {
  listingTypeOf,
  type RunId,
  type CommitOrdinal,
  type LocalSnapshot,
  type SessionRow,
  type DisplayRow,
  type SessionRowDraft,
} from '@shared/schemas';
import type {
  StreamChunkEvent,
  StreamEndEvent,
  StreamStartEvent,
} from './agentEvent';
import type {
  RunChanged,
  DatabaseAggregateClosed,
  DatabaseReadFailed,
  DatabaseWriteFailed,
} from './database';
import type { LiveText } from './liveText';
import type { RowOf } from './runRowsShape';
import type { RunStateRowType } from './runState';
import type { WithBlobs } from './historyTurns';

/** Every view follows the listing and the spend, even with no run open. */
export function isListed(row: DisplayRow): boolean {
  return row.type === 'usage' || listingTypeOf(row) !== null;
}

/** The two changes the host must hear about even when no window is
 * following the run. Leave tool output and the run's reply behind. */
export function noticeOf(row: DisplayRow) {
  if (row.type === 'run.end' && row.error)
    return { commit: row.commit, runId: row.aggregateId, error: row.error };
  if (
    row.type === 'tool.end' &&
    row.result?.status === 'executed' &&
    row.result.edits?.length
  )
    return {
      commit: row.commit,
      runId: row.aggregateId,
      edits: row.result.edits,
    };
}

export type SessionNotice = NonNullable<ReturnType<typeof noticeOf>>;

/** Committed display rows, as a display read of the store returns them, and
 *  the commits they cover: every one above `from` through `through`. */
export interface CommittedRows {
  readonly rows: readonly DisplayRow[];
  readonly from: CommitOrdinal;
  readonly through: CommitOrdinal;
}

/** Whether this fiber runs a publisher job: one that opened another would
 *  publish the inner job's rows before its own transaction committed. */
export const InPublisherJob = Context.Reference<boolean>(
  '@texra-ai/worldline/session/InPublisherJob',
  { defaultValue: () => false },
);

/** A row that is not part of any run's state, or a run's end, which nothing
 *  continues from until the next open applies it: any job may append it as
 *  is, with the blobs it stores. */
export type NonStateDraft = WithBlobs<
  Exclude<
    SessionRowDraft,
    { type: Exclude<RunStateRowType, 'run.end' | 'run.stop'> }
  >
>;

/** Rows another owner decides inside a job, appended with the job's own
 *  batch so both commit or neither. */
export type Alongside = Effect.Effect<
  readonly NonStateDraft[],
  never,
  Scope.Scope
>;

/** One ordered append to the log, as the publisher hands it to a job: a
 *  savepoint of the job's one transaction. A row that is part of a run's
 *  state goes through `runStateAppend` instead, which only the run's cell
 *  (`RunCell.append`) and the session's requests hold. */
export type Append = (
  events: readonly NonStateDraft[],
) => Effect.Effect<
  readonly SessionRow[],
  DatabaseAggregateClosed | DatabaseWriteFailed
>;

/**
 * The one publisher of a root's facts. Every write to the log is a job that
 * runs where it is called, as one uninterrupted turn, so the commit order
 * of the table is the order of the calls: a trace row the tool emitted, the
 * loop's result batch that follows it, and a surface's decision all land in
 * program order, whichever fiber produced them. A job receives the log's
 * `Append` and writes through it; one that opens another publication is a
 * defect.
 */
export class SessionEvents extends Context.Service<
  SessionEvents,
  {
    /** Run one job now, as one SQLite transaction, and return its value
     *  with the last commit it made
     *  (`through`, null for a job that appended nothing): reads of committed
     *  rows and the appends that depend on them, committed together or not
     *  at all, with no other write between them. An append rejection is one of two typed
     *  failures: `DatabaseAggregateClosed`, a target the process does not
     *  hold open, and `DatabaseWriteFailed`, the batch rolled back for any
     *  other reason; a job that lets one through writes nothing, and a
     *  transaction that fails to commit is `DatabaseWriteFailed` too.
     *  Neither is retried or converted here. A job is database-only: it
     *  awaits nothing, which is what keeps the transaction one turn.
     *  Called from inside a job, it is a defect. */
    readonly transact: <A, E>(
      job: (append: Append) => Effect.Effect<A, E>,
    ) => Effect.Effect<
      { readonly value: A; readonly through: CommitOrdinal | null },
      E | DatabaseWriteFailed
    >;
    /** Run one job synchronously and return: the door for a producer with
     *  no fiber to wait on (a trace sink, a follow-up's acceptance). The job
     *  has committed, or failed, when the call returns. A refused append is
     *  never retried: the job hears it, `failed` hears the job's own
     *  failure (a run's trace keeps either for the run's end, the session
     *  log's `lost`), and the publisher logs it. A job given after the
     *  publisher closed goes nowhere, and says so. */
    readonly detach: (
      job: (
        append: Append,
      ) => Effect.Effect<
        unknown,
        DatabaseAggregateClosed | DatabaseReadFailed | DatabaseWriteFailed
      >,
      failed?: (error: unknown) => void,
    ) => void;
    /** Apply one event of a stream to the session's live text, now: the
     *  synchronous door beside {@link detach} for what is never a row. The
     *  text a row finishes is dropped as the job that commits the row
     *  publishes it, so nothing but this and a commit changes it. */
    readonly streamText: (
      runId: RunId,
      event: StreamStartEvent | StreamChunkEvent | StreamEndEvent,
    ) => void;
    /** The live text as of now: the text of every row still open. A reader
     *  reads it in the step that reads {@link since}, so the rows it is
     *  handed are the ones that text already left. */
    readonly liveText: () => LiveText;
    /** What this process knows that no row says, as of now: the runs a
     *  launch here holds and the requests their calls wait on a person for.
     *  Each has one writer, which holds the fact and states it whole. */
    readonly local: () => LocalSnapshot;
    /** Replace the parts of {@link local} that `part` names, now. A writer
     *  that states a fact before it commits the rows the fact is about has
     *  it read before those rows. */
    readonly setLocal: (part: Partial<LocalSnapshot>) => void;
    /** The head at subscription, then after changes the reader needs. A
     *  session's writer waits for each commit. A window follows the
     *  listing, local state and its selected runs. A run reads only the
     *  changes requested for that run. A slow reader hears once
     *  for any number of changes, including the final one at close. */
    readonly changed: (
      interest:
        | 'commits'
        | 'notices'
        | {
            readonly transcripts: ReadonlySet<RunId>;
            readonly follow: 'commits' | 'listing';
          }
        | {
            readonly runId: RunId;
            readonly kind: 'input' | 'lifecycle' | 'transcript';
          },
    ) => Stream.Stream<CommitOrdinal>;
    /** Remove a run and its dependents: the deletion's transaction is a
     *  job like any other, so what this publisher tracks forgets every run
     *  it names. */
    readonly removeRun: (
      id: RunId,
      expectedStartCommit: CommitOrdinal,
    ) => Effect.Effect<
      RowOf<'run.removed'>,
      DatabaseAggregateClosed | RunChanged | DatabaseWriteFailed
    >;
    /** Close the session events: no publication is taken after it, and
     *  each reader of {@link changed} and {@link all} ends after one
     *  more step. Nothing is left to wait for, every job having finished in
     *  its own call. Idempotent; the publisher's scope closes it too. */
    readonly close: Effect.Effect<void>;
    /** Whether the session events have closed, by {@link close} or the
     *  publisher's scope: the one record of the session's doors being shut,
     *  which its trace sink and its view's subscriptions read. */
    readonly closed: () => boolean;
    /** The last commit this publisher published; the store's commit when
     *  it opened, before any. Where a reader that starts now begins. */
    readonly head: () => CommitOrdinal;
    /** A view at or past this commit has the current listing. Before the
     *  first listing change, only commits since opening are known. */
    readonly listingHead: () => CommitOrdinal;
    /** The rows committed above `cursor` through {@link head}, as the
     *  publisher holds them from the jobs that wrote them (nothing is read
     *  back). Read in the caller's own step, with {@link liveText} and
     *  {@link local}, it is one reading of the session: no job runs in
     *  between. The publisher keeps the newest commits only: a `from` above
     *  `cursor` says the commits between are not among `rows`, and the
     *  caller reads those from the store. */
    readonly since: (cursor: CommitOrdinal) => CommittedRows;
    /** The last commit of the latest batch with an edit or a failure. */
    readonly noticeHead: () => CommitOrdinal;
    /** Edits and failures in commit order, with the position each read
     * covered even if rows have been collected in the meantime. */
    readonly notices: (fromCommit: CommitOrdinal) => Stream.Stream<
      {
        readonly rows: readonly SessionNotice[];
        readonly through: CommitOrdinal;
      },
      DatabaseReadFailed
    >;
    /** Every event with commit above `fromCommit`, in commit order across
     *  aggregates, then the tail, which ends when the session closes.
     *  Transcript rows of unsubscribed
     *  aggregates included: the live tail and the frozen NDJSON projection
     *  read it.
     *  `drained`, when given, receives the commit each read or batch
     *  covered, rows it could not materialize included, once every row of
     *  it has reached the reader; the transport layer never sets it. */
    readonly all: (
      fromCommit: CommitOrdinal,
      drained?: SubscriptionRef.SubscriptionRef<CommitOrdinal>,
    ) => Stream.Stream<DisplayRow, DatabaseReadFailed>;
  }
>()('@texra-ai/worldline/session/SessionEvents') {}

export type SessionEventsShape = Context.Service.Shape<typeof SessionEvents>;
