/** A run's records (its latest `run.config` and `run.report`) and its
 *  terminal result from committed rows. */

import { Effect, Result } from 'effect';

import { runViewOf } from '@shared/session/sessionView';
import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import type { SessionLogShape } from '@shared/session/sessionLog';
import type { RunRows } from '@shared/session/runRowsShape';
import {
  type CommitOrdinal,
  pricedUsage,
  sumUsageStats,
  type RunEnd,
  type RunId,
  type AgentConfig,
  isAgentRunRecord,
  type RunRecord,
} from '@shared/schemas';

/** A read of a run's records, over the session services `R`. */
type RecordRead<A, R = SessionLog> = Effect.Effect<A, DatabaseReadFailed, R>;

/** The listing holds the current activation and its end. Only a cut
 *  preceding this activation needs a lookup in the stored boundaries. */
export function lifecycleAt(
  log: Pick<SessionLogShape, 'lifecycle'>,
  held: RunRows | null,
  through: CommitOrdinal | undefined,
): ReturnType<SessionLogShape['lifecycle']> {
  const activation = held?.activation ?? null;
  return activation && through !== undefined && activation.commit > through
    ? log.lifecycle(activation.aggregateId, through)
    : Effect.succeed({ activation, next: held?.end ?? null });
}

/** The outcome and spend of a handle's activation, or a program child's
 *  last activation as of the parent's end. */
const runEndOf = Effect.fn('runEndOf')(function* (
  runId: RunId,
  held: RunRows,
  when: { after: CommitOrdinal } | { through: CommitOrdinal } | undefined,
): Effect.fn.Return<
  { end: NonNullable<RunRows['end']>; usage: RunEnd['usage'] } | null,
  DatabaseReadFailed,
  SessionLog | SessionViewAccess
> {
  const log = yield* SessionLog;
  const { activation: start, next: end } = yield* lifecycleAt(
    log,
    held,
    when && ('after' in when ? when.after : when.through),
  );
  if (when && 'after' in when && start?.commit !== when.after) return null;
  if (end?.type !== 'run.end') return null;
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
  // Only the requested run needs its output. For a program add the
  // charges of children this activation started, each as of this end.
  const children =
    held.launch &&
    'program' in held.launch.config &&
    held.launch.config.program !== null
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
  return { end, usage };
});

/** The complete launch corresponding to the configuration in this view. */
const recordOf = (facts: RunRows | null): RecordRead<RunRecord | null> => {
  const row = facts?.launch;
  if (!row) return Effect.succeed(null);
  return 'name' in row.config
    ? Effect.succeed(row.config)
    : SessionLog.use((log) => log.config(row));
};

/** Read the complete recorded agent configuration at this commit. */
export const readAgentConfig = (
  facts: RunRows | null,
): RecordRead<AgentConfig | null> =>
  Effect.map(recordOf(facts), (record) =>
    record && isAgentRunRecord(record) ? record : null,
  );

/** A model-only switch keeps the last explicit backend. Start at the
 *  current launch if it is in range, or seek back to a fork's cut. */
export const readRunBinding = Effect.fn('readRunBinding')(function* (
  runId: RunId,
  through?: number,
) {
  const log = yield* SessionLog;
  const latest = (yield* log.facts(runId))?.launch;
  let row =
    latest && (through === undefined || latest.seq <= through)
      ? latest
      : yield* log.last(runId, 'run.config', through);
  let modelId: string | null = null;
  let backend: string | null = null;
  while (row?.type === 'run.config') {
    modelId ??= row.config.model ?? null;
    backend ??= row.binding?.backend ?? null;
    if (modelId !== null && backend !== null) break;
    row = yield* log.last(
      runId,
      modelId === null ? 'run.config' : 'binding',
      row.seq - 1,
    );
  }
  return { modelId, backend };
});

/** Reads of a run's named records from the session database. */
export function getRunRecords(runId: RunId) {
  const facts = SessionLog.use((log) => log.facts(runId));
  return {
    /** The run has a `run.start` the database still lists: absent, or
     *  closed by its deletion marker, reads false. */
    exists: (): RecordRead<boolean> =>
      Effect.map(facts, (held) => held !== null),
    readRunRecord: (): RecordRead<RunRecord | null> =>
      Effect.flatMap(facts, recordOf),
    readConfig: (): RecordRead<AgentConfig | null> =>
      Effect.flatMap(facts, readAgentConfig),
    readReport: (): RecordRead<string | null> =>
      SessionLog.use((log) =>
        Effect.gen(function* () {
          if (!(yield* log.facts(runId))) return null;
          const row = yield* log.last(runId, 'run.report');
          return row?.type === 'run.report' ? row.report : null;
        }),
      ),
    /** The skills the run's latest `tools.offered` row listed. */
    readSkills: (): RecordRead<readonly string[]> =>
      SessionLog.use((log) =>
        Effect.map(log.last(runId, 'tools.offered'), (row) =>
          row?.type === 'tools.offered' ? row.payload.skills : [],
        ),
      ),
    /** The latest activation's terminal result, absent before its end. */
    readRunEnd: () =>
      Effect.map(readActivationResult(runId), (result) => result?.end ?? null),
  };
}

/** The committed end and its position for the requested activation, or
 * the latest activation while reading a run's records. */
export const readActivationResult = Effect.fn('readActivationResult')(
  function* (runId: RunId, after?: CommitOrdinal) {
    const log = yield* SessionLog;
    const held = yield* log.facts(runId);
    if (!held) return null;
    const found = yield* runEndOf(
      runId,
      held,
      after === undefined ? undefined : { after },
    );
    if (!found) return null;
    const result = yield* log.result(found.end);
    if (!result) return null;
    return {
      at: found.end.commit,
      end: found.usage ? { ...result, usage: found.usage } : result,
    };
  },
);
