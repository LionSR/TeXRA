/** A run's records (its latest `run.config`, `run.report` and
 *  `process.exit`) and its terminal result: database reads of committed
 *  rows. */

import { Effect, Result, Schema } from 'effect';

import { SessionRoots } from '@platform/rootedFs';
import { DatabaseReadFailed } from '@shared/session/database';
import {
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import type { RunRows } from '@shared/session/runRowsShape';
import {
  type CommitOrdinal,
  pricedUsage,
  programOf,
  sumUsageStats,
  RunWorkspaceFilesSchema,
  type RunEnd,
  type SessionRow,
  type RunId,
  type AgentConfig,
  isAgentRunRecord,
  type RunRecord,
} from '@shared/schemas';

/** What a read of a run's records takes from its session. */
type RecordServices =
  | SessionLog
  | SessionViewAccess
  | RunHistory
  | SessionRoots;

/** A read of a run's records, over the session services `R`. */
type RecordRead<A, R = SessionLog> = Effect.Effect<A, DatabaseReadFailed, R>;

/** A run's history and its lifecycle rows among it (`run.activate` and
 *  `run.end` are history rows), from one read. */
const rowsOf = (runId: RunId) =>
  Effect.map(
    SessionLog.use((log) => log.history(runId)),
    (history) => ({
      lifecycles: history.filter(
        (row) => row.type === 'run.activate' || row.type === 'run.end',
      ),
      history,
    }),
  );

/**
 * The terminal result of the lifecycle the `lifecycles` rows end with: its
 * `run.end`'s outcome, error and output, a process run's exit, and the
 * usage its activation spent: what its `history` rows from its own
 * `run.activate` on and its label's request record ({@link pricedUsage}; a
 * program's with its children's then); none with no end.
 */
const runEndOf = Effect.fn('runEndOf')(function* (
  runId: RunId,
  held: RunRows,
  lifecycles: readonly SessionRow[],
  history: readonly SessionRow[],
): Effect.fn.Return<
  RunEnd | null,
  DatabaseReadFailed,
  SessionLog | SessionViewAccess
> {
  // The activation's own rows begin at its `run.activate`, or with the run.
  // An activation clears the end of the lifecycle before it.
  const last = lifecycles.at(-1);
  if (last?.type !== 'run.end') return null;
  const end = last;
  const start = lifecycles.findLast((row) => row.type === 'run.activate');
  const from = start?.seq ?? -1;
  const during = (commit: CommitOrdinal) =>
    commit > (start?.commit ?? -1) && commit <= end.commit;
  // The spend of the rows this activation wrote, and of its label's request.
  const { label } = held;
  const spent = [
    ...history.filter((row) => row.seq >= from && row.seq <= end.seq),
    ...(label && during(label.commit) ? [label] : []),
  ].flatMap((row) => pricedUsage(row) ?? []);
  // A program's work is its children's runs, which hold what it cost: those this activation started, each as it had ended
  // by this end, whatever a later resume of it spent.
  const children =
    held.config && programOf(held.config) !== null
      ? yield* Effect.filterMapEffect(
          // The view rebuilt from the log at this call, not the current
          // one, which trails it.
          (yield* (yield* SessionViewAccess).read([])).runs.get(runId)
            ?.childIds ?? [],
          Effect.fnUntraced(function* (child) {
            const facts = yield* SessionLog.use((log) => log.facts(child));
            if (facts === null || !during(facts.start?.commit ?? -1))
              return Result.failVoid;
            const asOf = (row: SessionRow) => row.commit <= end.commit;
            const rows = yield* rowsOf(child);
            const ended = yield* runEndOf(
              child,
              facts,
              rows.lifecycles.filter(asOf),
              rows.history.filter(asOf),
            );
            return Result.fromNullishOr(ended?.usage, () => undefined);
          }),
        )
      : null;
  const all = children === null ? spent : [...spent, ...children];
  const usage = all.length === 0 ? undefined : sumUsageStats(all);
  const { outcome, error, output } = end;
  const { exit } = held;
  return {
    outcome,
    ...(error !== undefined ? { error } : {}),
    ...(usage !== undefined ? { usage } : {}),
    // The facts hold the run's latest exit: only this activation's is its.
    ...(exit !== null && during(exit.commit)
      ? { exit: { code: exit.code, timedOut: exit.timedOut } }
      : {}),
    output,
  } satisfies RunEnd;
});

/** The agent configuration in a run's facts: its latest `run.config` row
 *  when that is an agent's, else null. For a caller that already holds
 *  the facts; `getRunRecords(runId).readConfig()` reads them. */
export const agentConfigOf = (facts: RunRows | null): AgentConfig | null => {
  const record = facts?.config ?? null;
  return record !== null && isAgentRunRecord(record) ? record : null;
};

/** Reads of a run's named records from the session database. */
export function getRunRecords(runId: RunId) {
  const facts = SessionLog.use((log) => log.facts(runId));
  /** The run's facts, its lifecycle rows and its history; none for a run
   *  the store does not hold open, which the record reads report as absent
   *  too. */
  const whole = Effect.flatMap(facts, (held) =>
    held === null
      ? Effect.succeed(null)
      : Effect.map(rowsOf(runId), (rows) => ({ held, ...rows })),
  );
  const read = <A>(select: (facts: RunRows | null) => A): RecordRead<A> =>
    Effect.map(facts, select);
  /** The run's loaded state, or null with no run history. A run whose rows
   *  this build cannot apply is a failed read of that run, never a rejection
   *  of the caller's own writes. */
  const loaded = RunHistory.use((history) => history.load(runId)).pipe(
    Effect.catchTag('RunHistoryRefused', (refused) =>
      Effect.flatMap(SessionRoots, (roots) =>
        Effect.fail(
          new DatabaseReadFailed({ path: roots.storage, cause: refused }),
        ),
      ),
    ),
  );
  /** The latest `run.config` row; the database reads a closed run as absent. */
  const readRecord = (): RecordRead<RunRecord | null> =>
    read((held) => held?.config ?? null);
  return {
    /** The run has a `run.start` the database still lists: absent, or
     *  closed by its deletion marker, reads false. */
    exists: (): RecordRead<boolean> => read((held) => held !== null),
    readRunRecord: readRecord,
    readConfig: (): RecordRead<AgentConfig | null> => read(agentConfigOf),
    readReport: (): RecordRead<string | null> =>
      read((held) => held?.report ?? null),
    /** The workspace files the run edited, loaded from its finished calls
     *  (`RunState.edited`). A run with no run history edited nothing here. */
    readWorkspaceFiles: (): RecordRead<readonly string[], RecordServices> =>
      Effect.map(loaded, (state) =>
        Schema.decodeUnknownSync(RunWorkspaceFilesSchema)(state?.edited ?? []),
      ),
    /** The skills the run's latest `tools.offered` row listed. */
    readSkills: (): RecordRead<readonly string[], RecordServices> =>
      Effect.map(loaded, (state) => state?.offeredWith.skills ?? []),
    /** The run's terminal result ({@link runEndOf}), or null while the
     *  lifecycle it is in has not ended; `after` an activation's commit, the
     *  end of that activation, whatever later ones wrote. */
    readRunEnd: (
      after?: CommitOrdinal,
    ): RecordRead<RunEnd | null, RecordServices> =>
      Effect.flatMap(whole, (run) => {
        if (run === null) return Effect.succeed(null);
        const { held, lifecycles, history } = run;
        if (after === undefined)
          return runEndOf(runId, held, lifecycles, history);
        // Its end, or none if the next activation comes first.
        const end = lifecycles.findIndex((row) => row.commit > after);
        return runEndOf(
          runId,
          held,
          end < 0 ? [] : lifecycles.slice(0, end + 1),
          history,
        );
      }),
  };
}
