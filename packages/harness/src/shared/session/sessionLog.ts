/**
 * The session log's shape: the session's doors to its store, on its one
 * publisher (`SessionEvents`), and the reads beside them. The session layer
 * builds it over the store (`sessionStore.ts`); its tag is `SessionLog`
 * (`runHistory.ts`).
 */

import type { RunId, CommitOrdinal, RunEnd, SessionRow } from '@shared/schemas';
import type { Effect } from 'effect';
import type { StoredAgentEvent } from './agentEvent';
import type {
  DatabaseAggregateClosed,
  DatabaseWriteFailed,
  RunReads,
} from './database';
import type {
  Append,
  NonStateDraft,
  SessionEventsShape,
} from './sessionEvents';
import type { RunRows } from './runRowsShape';

/** A write the store refused: nothing was written. */
export type LogWriteError = DatabaseAggregateClosed | DatabaseWriteFailed;

/**
 * The session's doors to its store, on its one publisher, and the reads
 * beside them. Every awaited write is one {@link transact} (a run's own rows
 * too, through the session's run history); trace rows go through
 * {@link publish}.
 */
export interface SessionLogShape
  extends
    RunReads,
    Pick<
      SessionEventsShape,
      'changed' | 'recentRows' | 'liveText' | 'streamText' | 'endStream'
    > {
  /** Whether the store is a file, which outlives the session. Runs of a
   *  session kept in memory leave nothing in its storage directory. */
  readonly persistent: boolean;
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
  /** Append one trace event of `runId` as its row (display rows only: none
   *  is part of the run's state). A row the store refuses is the run's own
   *  to hear ({@link lost}), so this never fails. */
  publish(runId: RunId, event: StoredAgentEvent): Effect.Effect<void>;
  /** The first row of `runId` the store refused, taken, as its `run.end`
   *  error. */
  lost(runId: RunId): Effect.Effect<RunEnd['error'] | undefined>;
  /** The view applied every row committed so far, and the terminal-result
   *  presenter read the view's tail past it. */
  readonly drained: Effect.Effect<void>;
  /** Wait only for this activation's end and the notices preceding it. */
  readonly presented: (commit: CommitOrdinal) => Effect.Effect<void>;
  /** Children started during this activation, newest first. */
  readonly childRecords: (
    parent: RunId,
    after: CommitOrdinal,
    through: CommitOrdinal,
  ) => Effect.Effect<readonly RunRows[]>;
  /** The latest commit on the session's publisher. */
  now(): CommitOrdinal;
}
