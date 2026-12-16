/** A run's records (its latest `run.config` and `run.report`) and its
 *  terminal result from committed rows. */

import { Effect } from 'effect';

import type { DatabaseReadFailed } from '@shared/session/database';
import { SessionLog } from '@shared/session/runHistory';
import type { SessionLogShape } from '@shared/session/sessionLog';
import type { RunRows } from '@shared/session/runRowsShape';
import {
  type CommitOrdinal,
  pricedUsage,
  sumUsageStats,
  type TokenUsageStats,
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

/** Read the latest report only for a run with a readable start. A damaged
 *  start can still have a sequence and a report in storage. */
export const readRunReport = (
  facts: RunRows | null,
): RecordRead<string | null> => {
  const start = facts?.start;
  if (!start) return Effect.succeed(null);
  return SessionLog.use((log) =>
    Effect.map(log.last(start.aggregateId, 'run.report'), (row) =>
      row?.type === 'run.report' ? row.report : null,
    ),
  );
};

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
      Effect.flatMap(facts, readRunReport),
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
    // Collect each child before its parent. Add a child's total after the
    // parent's calls and title, newest child first, to preserve rounding.
    const charges: {
      range: [fromSeq: number, endCommit: CommitOrdinal];
      additional: TokenUsageStats[];
      parent: TokenUsageStats[];
    }[] = [];
    const collect = Effect.fnUntraced(function* (
      facts: RunRows,
      parent: TokenUsageStats[],
      through?: CommitOrdinal,
    ): Effect.fn.Return<RunRows['end'], DatabaseReadFailed> {
      const { activation: start, next: end } = yield* lifecycleAt(
        log,
        facts,
        through ?? after,
      );
      if (end?.type !== 'run.end') return null;
      if (
        through !== undefined
          ? end.commit > through
          : after !== undefined &&
            (start?.commit !== after || end.commit <= after)
      )
        return null;
      const from = start?.commit ?? 0;
      const { launch, label } = facts;
      const additional: TokenUsageStats[] = [];
      if (label && label.commit > from && label.commit <= end.commit) {
        const title = pricedUsage(label);
        if (title) additional.push(title);
      }
      if (
        launch &&
        'program' in launch.config &&
        launch.config.program !== null
      ) {
        const children = yield* log.childRecords(
          end.aggregateId,
          from,
          end.commit,
        );
        for (const child of children)
          yield* collect(child, additional, end.commit);
      }
      charges.push({
        range: [start?.seq ?? 1, end.commit],
        additional,
        parent,
      });
      return end;
    });
    const total: TokenUsageStats[] = [];
    const end = yield* collect(held, total);
    if (!end) return null;
    const amounts = yield* log.spend(charges.map(({ range }) => range));
    for (const [index, { additional, parent }] of charges.entries()) {
      const own = amounts[index];
      if (own && (own.length || additional.length))
        parent.push(sumUsageStats(own.concat(additional)));
    }
    const [usage] = total;
    const result = yield* log.result(end);
    if (!result) return null;
    return {
      at: end.commit,
      end: usage ? { ...result, usage } : result,
    };
  },
);
