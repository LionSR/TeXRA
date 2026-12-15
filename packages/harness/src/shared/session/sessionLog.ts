/**
 * The session log's shape: the session's doors to its store, on its one
 * publisher (`SessionEvents`), and the reads beside them. The session layer
 * builds it over the store (`sessionStore.ts`); its tag is `SessionLog`
 * (`runHistory.ts`).
 */

import type {
  RunId,
  CommitOrdinal,
  DisplayRow,
  RunEnd,
  SessionRow,
} from '@shared/schemas';
import type { Effect, Stream, SubscriptionRef } from 'effect';
import type { AgentEvent } from './agentEvent';
import type {
  Database,
  DatabaseAggregateClosed,
  DatabaseReadFailed,
  DatabaseWriteFailed,
  SessionStoreMovedAside,
  StoredBlobs,
} from './database';
import type { RunRowRead, RunRowsRead } from './runRowReads';
import type { RunRows } from './runRowsShape';
import type {
  Append,
  NonStateDraft,
  SessionEventsShape,
} from './sessionEvents';

/** A write the store refused: nothing was written. */
export type LogWriteError = DatabaseAggregateClosed | DatabaseWriteFailed;

/**
 * The session's doors to its store, on its one publisher, and the reads
 * beside them. Every awaited write is one {@link transact} (a run's own rows
 * too, through the session's run history); trace rows go through
 * {@link publish}.
 */
export interface SessionLogShape {
  /** One transaction on the session's publisher, returned once the view
   *  applied it: a batch of rows, or a job that reads
   *  committed rows and appends what depends on them with no other write
   *  between, through the ordered `append` it is handed. What must run only
   *  once it commits runs after the transaction returns. A rejection wrote
   *  nothing, comes back typed, never retried. */
  transact(
    events: readonly NonStateDraft[],
  ): Effect.Effect<readonly SessionRow[], LogWriteError>;
  transact<A, E>(
    job: (append: Append) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E | LogWriteError>;
  /** Publish one trace event (display rows only: no {@link AgentEvent} is
   *  part of the run's state) as its row, a stream's as transient text; its
   *  order is this call, a rejection the run's own ({@link lost}). */
  publish(runId: RunId, event: AgentEvent): void;
  /** The first row of `runId` the store refused, taken, as its `run.end`
   *  error. */
  lost(runId: RunId): Effect.Effect<RunEnd['error'] | undefined>;
  /** The view applied every row committed so far, and the terminal-result
   *  presenter read the view's tail past it. */
  readonly drained: Effect.Effect<void>;
  /** The current commit ordinal: where a new reader starts its {@link tail}. */
  now(): CommitOrdinal;
  /** Rows that issue or update calls across all runs, in commit order. */
  calls(
    from: CommitOrdinal,
    through: CommitOrdinal,
  ): Stream.Stream<SessionRow, DatabaseReadFailed>;
  /** A run's history rows, the kinds its state reads, in seq order,
   *  up to and including `through` when forking. */
  history(
    id: RunId,
    through?: number,
  ): Effect.Effect<readonly SessionRow[], DatabaseReadFailed>;
  /** What one read (`RUN_ROW_READS`) makes of the rows of its kinds, read
   *  through the type index of a run's aggregate, up to a fork's cut. */
  runRows<R extends RunRowRead>(
    id: RunId,
    read: R,
    through?: number,
  ): Effect.Effect<RunRowsRead<R>, DatabaseReadFailed>;
  /** The strings under `digests`: what the rows name by address (media
   *  bytes, a tool edit's proposal). A digest the store lacks fails the
   *  read, so the lookup it answers is total over `digests`. */
  blobs(
    digests: readonly string[],
  ): Effect.Effect<StoredBlobs, DatabaseReadFailed>;
  /** Files changed by this run's completed tools. */
  readonly workspaceFiles: Database['Service']['readWorkspaceFiles'];
  /** The result of a previous call with this key, if any. */
  readonly reusable: Database['Service']['readReusable'];
  /** The charges of one activation's responses and summaries. */
  readonly spend: Database['Service']['readSpend'];
  /** The runs that asked for work, now and at the last end. */
  readonly asking: Database['Service']['readAsking'];
  /** Pending messages in commit order, with the run's stop and end. */
  readonly inbox: Database['Service']['readInbox'];
  /** The input status for one send, without the pending messages. */
  readonly delivery: Database['Service']['readDelivery'];
  /** A run's record, from the newest row of each record kind;
   *  null while the store holds no open run under the id. */
  facts(runId: RunId): Effect.Effect<RunRows | null, DatabaseReadFailed>;
  /** The candidate runs under a run, including through ended parents. */
  readonly descendants: Database['Service']['readDescendants'];
  /** The bounds of one activation, including a superseded one. */
  readonly lifecycle: Database['Service']['readLifecycle'];
  /** A run's display rows, its priced `usage` rows among them; empty when
   *  the run never existed or was removed. */
  readonly display: Database['Service']['readDisplayAggregate'];
  /** The events of the requested transcript ranges, with their boundaries. */
  readonly transcripts: Database['Service']['readTranscripts'];
  /** The head on subscribe and on changes to this run's input or lifecycle. */
  readonly runChanges: SessionEventsShape['runChanges'];
  /** Every display row above `fromCommit` in commit order, then the live
   *  tail. `drained` receives the commit each forward read covered. */
  tail(
    fromCommit: CommitOrdinal,
    drained?: SubscriptionRef.SubscriptionRef<CommitOrdinal>,
  ): Stream.Stream<DisplayRow, DatabaseReadFailed>;
  /** Set when opening the store moved a damaged file aside; the host that
   *  opened the session presents it once. */
  readonly movedAside: SessionStoreMovedAside | null;
}
