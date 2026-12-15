/** A run's records (its latest `run.config` and `run.report`) and its
 *  terminal result from committed rows. */

import { Effect, Result } from 'effect';

import { runViewOf } from '@shared/session/sessionView';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import type { RunRows } from '@shared/session/runRowsShape';
import {
  type CommitOrdinal,
  pricedUsage,
  programOf,
  sumUsageStats,
  type RunEnd,
  type RunId,
  type AgentConfig,
  isAgentRunRecord,
  type RunRecord,
} from '@shared/schemas';

/** A read of a run's records, over the session services `R`. */
type RecordRead<A, R = SessionLog> = Effect.Effect<A, DatabaseReadFailed, R>;

/** The outcome and spend of a handle's activation, or a program child's
 *  last activation as of the parent's end. */
const runEndOf = Effect.fn('runEndOf')(function* (
  runId: RunId,
  held: RunRows,
  when: { after: CommitOrdinal } | { through: CommitOrdinal } | undefined,
): Effect.fn.Return<
  RunEnd | null,
  DatabaseReadFailed,
  SessionLog | SessionViewAccess
> {
  const log = yield* SessionLog;
  let { activation: start, end } = held;
  if (when) {
    const cut = 'after' in when ? when.after : when.through;
    // The run's record already holds the latest activation and its end.
    if (start && start.commit > cut) {
      const earlier = yield* log.lifecycle(runId, cut);
      start = earlier.activation;
      end = earlier.next?.type === 'run.end' ? earlier.next : null;
    }
  }
  if (end === null) return null;
  if (
    when &&
    ('after' in when ? end.commit <= when.after : end.commit > when.through)
  )
    return null;
  const during = (commit: CommitOrdinal) =>
    commit > (start?.commit ?? -1) && commit <= end.commit;
  // The spend of the rows this activation wrote, and of its label's request.
  const { label } = held;
  const spent = yield* log.spend(runId, start?.seq ?? 1, end.seq);
  const title = label && during(label.commit) ? pricedUsage(label) : null;
  if (title) spent.push(title);
  // A program's work is its children's runs, which hold what it cost: those this activation started, each as it had ended
  // by this end, whatever a later resume of it spent.
  const children =
    held.config && programOf(held.config) !== null
      ? yield* Effect.filterMapEffect(
          runViewOf(yield* (yield* SessionViewAccess).latest, runId)
            ?.childIds ?? [],
          Effect.fnUntraced(function* (child) {
            const facts = yield* log.facts(child);
            if (facts === null || !during(facts.start?.commit ?? -1))
              return Result.failVoid;
            const ended = yield* runEndOf(child, facts, {
              through: end.commit,
            });
            return Result.fromNullishOr(ended?.usage, () => undefined);
          }),
        )
      : null;
  const all = children === null ? spent : [...spent, ...children];
  const usage = all.length === 0 ? undefined : sumUsageStats(all);
  const { outcome, error, exit, output } = end;
  return {
    outcome,
    ...(error !== undefined ? { error } : {}),
    ...(usage !== undefined ? { usage } : {}),
    ...(exit !== undefined ? { exit } : {}),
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
  const read = <A>(select: (facts: RunRows | null) => A): RecordRead<A> =>
    Effect.map(facts, select);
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
      SessionLog.use((log) =>
        Effect.gen(function* () {
          if (!(yield* log.facts(runId))) return null;
          const row = yield* log.last(runId, 'run.report');
          return row?.type === 'run.report' ? row.report : null;
        }),
      ),
    /** The workspace files the run's finished calls edited. */
    readWorkspaceFiles: (): RecordRead<readonly string[]> =>
      SessionLog.use((log) => log.workspaceFiles(runId)),
    /** The skills the run's latest `tools.offered` row listed. */
    readSkills: (): RecordRead<readonly string[]> =>
      SessionLog.use((log) =>
        Effect.map(log.last(runId, 'tools.offered'), (row) =>
          row?.type === 'tools.offered' ? row.payload.skills : [],
        ),
      ),
    /** The run's terminal result ({@link runEndOf}), or null while the
     *  lifecycle it is in has not ended; `after` an activation's commit, the
     *  end of that activation, whatever later ones wrote. */
    readRunEnd: (
      after?: CommitOrdinal,
    ): RecordRead<RunEnd | null, SessionLog | SessionViewAccess> =>
      Effect.flatMap(facts, (held) =>
        held === null
          ? Effect.succeed(null)
          : runEndOf(runId, held, after === undefined ? undefined : { after }),
      ),
  };
}
