/**
 * Database updates the projections in the transaction
 * that appends the events. On open it rebuilds a projection whose version
 * changed and catches up one whose checkpoint is behind.
 *
 * The listing indexes the newest row of each key. A repeated delivery
 * cannot replace the first copy or undo its consumption. The usage
 * projection keeps the total for the listing and indexes the individual
 * requests, calls and charges for a trace or a single activation. The
 * results index names only tool calls that edited files or can be reused.
 *
 * All read decoded events only, never `event.data`.
 */
import { Effect, Schema } from 'effect';
import { withLogChannel } from '@logger/effectLog';
import {
  DisplayRowSchema,
  listingKeyOf,
  listingTypeOf,
  PRICED_ROW_TYPES,
  pricedUsage,
  SessionRowDraftSchema,
  sumUsageStats,
  TokenUsageStatsSchema,
  type DisplayRow,
  type RunId,
  type SessionRow,
  type TokenUsageStats,
  NonNegativeIntSchema,
} from '@shared/schemas';
import { editedPaths } from '@shared/session/runFacts';
import { EVENT_COLUMNS, EVENT_JOINS, aggregateColumns } from './rowCodec';
import { AGGREGATE } from './rowReader';
import type { RowReader } from './rowReader';
import type { StoreConnection } from './storeConnection';

/** The `usage` display row a priced row shows, on that row's envelope, or
 *  none. The priced row is the source of the spend. */
export function usageRows(event: SessionRow): readonly DisplayRow[] {
  const usage = pricedUsage(event);
  if (usage === null) return [];
  const { aggregateId, seq, commit, at } = event;
  return [
    decodeUsageRow({
      type: 'usage',
      usage,
      aggregateId,
      seq,
      commit,
      at,
    }),
  ];
}
const decodeUsageRow = Schema.decodeUnknownSync(DisplayRowSchema);

/** The projections this build maintains; {@link PROJECTORS} has one each. */
const PROJECTION_NAMES = ['listing', 'usage', 'results'] as const;
type ProjectionName = (typeof PROJECTION_NAMES)[number];

const PROJECTORS = {
  listing: {
    // v3: a `run.position` is listed by where it stands (`listingKeyOf`).
    // v4: a row a catch-up cannot read is skipped, never listed.
    // v5: requests are not rows, so a request an earlier build left open
    // is listed no more.
    // v6: a process run's exit is on its `run.end`, so an earlier build's
    // `process.exit` row is listed no more.
    // v7: index pending messages and report recipients by delivery id.
    // v8: private reports need only the event index, like tool offers.
    version: 8,
    inputs: SessionRowDraftSchema.members
      .map((schema) => schema.fields.type.literal)
      .filter((type) => listingTypeOf({ type }) !== null),
    tables: ['listing_entry', 'follow_up'],
  },
  usage: {
    // v2: the rows carry `TurnUsage`'s count names and no `elapsedTime`.
    // v3: a model label's `run.description` is priced too.
    // v4: no `usage` row is stored: a display read takes it off its priced
    // row (`usageRows`).
    // v5: index model activity and its charges by commit.
    version: 5,
    inputs: [...PRICED_ROW_TYPES, 'usage'],
    tables: ['run_usage', 'model_activity'],
  },
  results: {
    version: 1,
    inputs: ['tool.result'],
    tables: ['tool_effect'],
  },
} as const;

/** The listing and usage every view reads, regardless of subscription. */
export const LISTED_KINDS: ReadonlySet<string> = new Set([
  ...PROJECTORS.listing.inputs,
  'usage',
]);
/** One projection's checkpoint: its projector's version and the commit it
 *  read through. A name this build does not know (a later build's, or one
 *  an earlier build kept) is ignored. */
const ProjectionStateSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.Int,
  through: NonNegativeIntSchema,
});

/** A projection this build owns (its version) and that has read every row
 *  through `top`; one with no state yet is current only on a store that
 *  never held a row, so a fresh store's first read writes nothing. */
const isCurrent = (
  name: ProjectionName,
  state: typeof ProjectionStateSchema.Type | undefined,
  top: number,
): boolean =>
  state === undefined
    ? top === 0
    : state.version === PROJECTORS[name].version && state.through >= top;

const RunUsageSchema = Schema.Struct({ usage: TokenUsageStatsSchema });
/** The usage data the listing and each indexed charge store. */
export const decodeStoredUsage = Schema.decodeUnknownSync(
  Schema.fromJsonString(RunUsageSchema),
);

/** The upkeep of a store's projections, in the caller's transaction on
 *  its connection: `read` decodes selected rows. */
export function projectionUpkeep(
  { exec, path }: Pick<StoreConnection, 'exec' | 'path'>,
  read: RowReader['read'],
) {
  const states = Effect.map(
    exec(
      'SELECT name, version, through_commit AS through FROM projection_state',
    ),
    (rows) =>
      new Map(
        Schema.decodeUnknownSync(Schema.Array(ProjectionStateSchema))(rows).map(
          (s) => [s.name, s],
        ),
      ),
  );
  const setState = (names: readonly ProjectionName[], through: number) =>
    exec(
      `INSERT INTO projection_state (name, version, through_commit)
       VALUES ${names.map(() => '(?, ?, ?)').join(', ')} ON CONFLICT(name) DO UPDATE SET
       version = excluded.version, through_commit = excluded.through_commit`,
      names.flatMap((name) => [name, PROJECTORS[name].version, through]),
    );
  const project = Effect.fnUntraced(function* (
    events: readonly SessionRow[],
    names: readonly ProjectionName[],
  ) {
    const listing = names.includes('listing');
    const usage = names.includes('usage');
    const results = names.includes('results');
    // Read and write each affected total once, even during a rebuild.
    const charges = new Map<
      RunId,
      { commit: number; items: TokenUsageStats[] }
    >();
    for (const event of events) {
      const { aggregateId, commit, type } = event;
      if (type === 'tool.result') {
        if (!results || event.payload.result.status !== 'executed') continue;
        const { reuseKey } = event.payload.result;
        const paths = editedPaths(event.payload);
        if (reuseKey !== undefined || paths.length > 0)
          yield* exec(
            'INSERT INTO tool_effect ("commit", reuse_key, paths) VALUES (?, ?, ?)',
            [
              commit,
              reuseKey ?? null,
              paths.length > 0 ? JSON.stringify(paths) : null,
            ],
          );
        continue;
      }
      if (listing && type === 'followup.queued') {
        const { content, followUpId } = event;
        // A report, notification, or message from a person asks no run
        // for an answer. Retain the first copy even after consumption.
        const sender =
          !('delivery' in content) && content.from.kind === 'run'
            ? content.from.runId
            : null;
        yield* exec(
          `INSERT INTO follow_up (aggregate, id, queued, sender)
           VALUES (${AGGREGATE}, ?, ?, ?) ON CONFLICT(aggregate, id) DO NOTHING`,
          [...aggregateColumns(aggregateId), followUpId, commit, sender],
        );
        continue;
      }
      if (listing && type === 'followup.consumed') {
        // Even when a damaged queue row was skipped, its id was consumed.
        yield* exec(
          `INSERT INTO follow_up (aggregate, id, consumed)
           VALUES (${AGGREGATE}, ?, ?) ON CONFLICT(aggregate, id) DO UPDATE
           SET consumed = excluded.consumed, sender = CASE WHEN ? THEN NULL ELSE sender END
           WHERE consumed IS NULL`,
          [
            ...aggregateColumns(aggregateId),
            event.followUpId,
            commit,
            event.disposition === 'dropped' ? 1 : 0,
          ],
        );
        continue;
      }
      if (listing && type !== 'usage') {
        const key = listingKeyOf(event);
        if (key !== null)
          yield* exec(
            `INSERT INTO listing_entry (aggregate, key, "commit")
             VALUES (${AGGREGATE}, ?, ?) ON CONFLICT(aggregate, key)
             DO UPDATE SET "commit" = excluded."commit"`,
            [...aggregateColumns(aggregateId), key, commit],
          );
      }
      if (!usage) continue;
      const charge = type === 'usage' ? event.usage : pricedUsage(event);
      // An append can contain the entire prompt or a tool's output. No
      // display or call read needs it. A summary contributes only its cost.
      if (
        (type === 'model.message' && event.payload.kind !== 'append') ||
        (type === 'context.edit' && charge !== null)
      )
        yield* exec(
          'INSERT INTO model_activity ("commit", usage) VALUES (?, ?)',
          [commit, charge === null ? null : JSON.stringify({ usage: charge })],
        );
      if (charge === null) continue;
      const group = charges.get(aggregateId);
      if (group) {
        group.commit = commit;
        group.items.push(charge);
      } else charges.set(aggregateId, { commit, items: [charge] });
    }
    for (const [id, { commit, items }] of charges) {
      const aggregate = aggregateColumns(id);
      const [prior] = yield* exec(
        `SELECT usage FROM run_usage WHERE aggregate = ${AGGREGATE}`,
        aggregate,
      );
      if (prior) items.unshift(decodeStoredUsage(prior.usage).usage);
      yield* exec(
        `INSERT INTO run_usage (aggregate, "commit", usage)
         VALUES (${AGGREGATE}, ?, ?) ON CONFLICT(aggregate) DO UPDATE
         SET "commit" = excluded."commit", usage = excluded.usage`,
        [...aggregate, commit, JSON.stringify({ usage: sumUsageStats(items) })],
      );
    }
  });
  return {
    /** One catch-up step: a projection another build versioned is emptied
     *  and rebuilt; one behind `top` reads up to 1,000 rows on. Whether
     *  every projection reached `top`. */
    catchUp: Effect.fn('projections.catchUp')(function* (top: number) {
      const current = yield* states;
      let all = true;
      for (const name of PROJECTION_NAMES) {
        const state = current.get(name);
        if (isCurrent(name, state, top)) continue;
        const own = state?.version === PROJECTORS[name].version;
        if (state !== undefined && !own)
          yield* Effect.logInfo(
            `Rebuilding the ${name} projection of ${path} (stored version ${state.version}, this build's ${PROJECTORS[name].version}).`,
          ).pipe(withLogChannel('sessionDatabase'));
        if (!own)
          for (const table of PROJECTORS[name].tables)
            yield* exec(`DELETE FROM ${table}`);
        const through = own ? state.through : 0;
        const rows =
          through >= top
            ? []
            : yield* exec(
                `SELECT ${EVENT_COLUMNS} FROM event e NOT INDEXED ${EVENT_JOINS}
                   WHERE e.type IN (SELECT value FROM json_each(?))
                     AND e."commit" > ? AND e."commit" <= ?
                   ORDER BY e."commit" LIMIT 1000`,
                [JSON.stringify(PROJECTORS[name].inputs), through, top],
              );
        const events = yield* read(rows);
        yield* project(events, [name]);
        const reached =
          rows.length < 1000
            ? top
            : Schema.decodeUnknownSync(Schema.Int)(rows.at(-1)?.commit);
        yield* setState([name], reached);
        all &&= reached >= top;
      }
      return all;
    }),
    /** A batch just appended: every projection, caught up at open, follows
     *  it. */
    follow: Effect.fn('projections.follow')(function* (
      events: readonly SessionRow[],
    ) {
      const through = events.at(-1)?.commit;
      if (through === undefined) return;
      yield* project(events, PROJECTION_NAMES);
      yield* setState(PROJECTION_NAMES, through);
    }),
  };
}
