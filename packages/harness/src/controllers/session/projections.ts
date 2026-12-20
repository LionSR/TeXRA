/**
 * Database updates the projections in the transaction
 * that appends the events. On open it rebuilds a projection whose version
 * changed and catches up one whose checkpoint is behind.
 *
 * The listing indexes the newest row of each key. A repeated delivery
 * cannot replace the first copy or undo its consumption. The usage
 * projection keeps the total for the listing and indexes the individual
 * requests, calls and charges for a trace or a single activation. The
 * card index locates a child's launching call without its parent's
 * transcript. The results index names calls that edited files or can be reused.
 * The conversation index numbers messages and locates their source events.
 *
 * All read decoded events only, never `event.data`.
 */
import { Effect, Record, Schema, Struct } from 'effect';
import { withLogChannel } from '@logger/effectLog';
import {
  listingKeyOf,
  listingTypeOf,
  PRICED_ROW_TYPES,
  pricedUsage,
  ROW_KINDS,
  SessionRowDraftSchema,
  sumUsageStats,
  TokenUsageStatsSchema,
  type RunId,
  type SessionRow,
  type TokenUsageStats,
  NonNegativeIntSchema,
} from '@shared/schemas';
import { editedPaths } from '@shared/session/runFacts';
import {
  EVENT_POSITION,
  EVENT_JOINS,
  EVENT_COLUMNS,
  MODEL_ACTIVITY,
  aggregateColumns,
} from './rowCodec';
import { AGGREGATE, PAGE_ROWS, type RowReader } from './rowReader';
import {
  indexConversation,
  CONVERSATION_TYPES,
  CONVERSATION_LOGS,
} from './conversation';
import { PROJECTION_TABLES } from './storeSchema';
import type { StoreConnection } from './storeConnection';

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
    // v9: compact display bodies for launches and ends, including child replies.
    // v10: index the latest plugin fact even if this process skips its value.
    // v11: identify a sender by the run that submitted its message.
    version: 11,
    inputs: SessionRowDraftSchema.members
      .map((schema) => schema.fields.type.literal)
      .filter((type) => listingTypeOf({ type }) !== null),
  },
  usage: {
    // v2: the rows carry `TurnUsage`'s count names and no `elapsedTime`.
    // v3: a model label's `run.description` is priced too.
    // v4: a display read takes a model call's usage off its priced row.
    // v5: index model activity and its charges by commit.
    // v6: index a process turn's own charge for activation results too.
    version: 6,
    inputs: PRICED_ROW_TYPES,
  },
  cards: {
    version: 1,
    inputs: ['script.call', 'model.message'],
  },
  conversation: {
    // v2: every numbered message has a role, including those omitted from previews.
    // v3: a new activation closes calls left by an interrupted owner.
    // v4: keep names and identifiers as JSON strings.
    // v5: the cumulative message count before each block of commits.
    // v6: a missing text link excludes its own row in every page.
    // v7: distinguish provider reasoning from other messages omitted in previews.
    version: 7,
    inputs: CONVERSATION_TYPES,
  },
  results: {
    version: 1,
    inputs: ['tool.result'],
  },
} as const;

const PROJECTION_NAMES = Struct.keys(PROJECTORS);
const RAW_COLUMNS = `${EVENT_POSITION}, e.type, e.version, e.data, s.parent_id AS parent`;
type ProjectionName = keyof typeof PROJECTORS;

// Repair and catch-up read the same event kinds. A damaged row outside
// those inputs can matter only through text shared with an indexed row.
const inputTypes = (names: readonly ProjectionName[]) =>
  JSON.stringify([
    ...new Set(names.flatMap((name) => [...PROJECTORS[name].inputs])),
  ]);
const ALL_INPUTS = inputTypes(PROJECTION_NAMES);
const INPUT_ROWS = `e.type IN (SELECT value FROM json_each(?)) AND ${CONVERSATION_LOGS}`;

// Changing which rows a build can read can change a projection even
// when the computation on those rows is unchanged.
const inputVersions = Record.map(PROJECTORS, ({ inputs }) =>
  JSON.stringify(
    [...new Set<keyof typeof ROW_KINDS>(inputs)]
      .toSorted()
      .map((type) => [type, ROW_KINDS[type].version]),
  ),
);

/** One projection's checkpoint: its projector's version and the commit it
 *  read through. A name this build does not know (a later build's, or one
 *  an earlier build kept) is ignored. */
const ProjectionStateSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.Int,
  inputs: Schema.NullOr(Schema.String),
  through: NonNegativeIntSchema,
});

const RunUsageSchema = Schema.Struct({ usage: TokenUsageStatsSchema });
/** The usage data the listing and each indexed charge store. */
export const decodeStoredUsage = Schema.decodeUnknownSync(
  Schema.fromJsonString(RunUsageSchema),
);

/** The upkeep of a store's projections, in the caller's transaction on
 *  its connection. */
export function projectionUpkeep(
  {
    exec,
    path,
    afterCommit,
  }: Pick<StoreConnection, 'exec' | 'path' | 'afterCommit'>,
  reader: RowReader,
) {
  const states = Effect.map(
    exec(
      `SELECT name, version, through_commit AS through, versions AS inputs
       FROM projection_state LEFT JOIN projection_inputs USING (name)`,
    ),
    (rows) =>
      new Map(
        Schema.decodeUnknownSync(Schema.Array(ProjectionStateSchema))(rows).map(
          (s) => [s.name, s],
        ),
      ),
  );
  // Only opening a store creates checkpoints. When a write restores old
  // text, SQLite deletes the checkpoints so the next open rebuilds them.
  const advance = (names: readonly ProjectionName[], through: number) =>
    exec(
      `UPDATE projection_state SET through_commit = ?
       WHERE name IN (${names.map(() => '?').join(', ')})`,
      [through, ...names],
    );
  const project = Effect.fnUntraced(function* (
    events: readonly SessionRow[],
    names: readonly ProjectionName[],
  ) {
    if (names.includes('conversation')) yield* indexConversation(events, exec);
    const listing = names.includes('listing');
    const usage = names.includes('usage');
    const results = names.includes('results');
    const cards: [number, string, string | null][] = [];
    const indexCards = names.includes('cards');
    // Read and write each affected total once, even during a rebuild.
    const charges = new Map<
      RunId,
      { commit: number; items: TokenUsageStats[] }
    >();
    for (const event of events) {
      const { aggregateId, commit, type } = event;
      if (type === 'script.call') {
        if (
          indexCards &&
          event.stageId !== undefined &&
          event.payload.logId !== null
        )
          cards.push([commit, event.payload.logId, event.stageId]);
        continue;
      }
      if (
        indexCards &&
        type === 'model.message' &&
        event.payload.kind === 'response'
      )
        for (const { logId } of event.payload.calls)
          cards.push([commit, logId, null]);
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
            ? JSON.stringify([content.from.runId, content.from.uid])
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
        if (type === 'run.config' || type === 'run.end') {
          const body = Struct.omit(event, [
            'type',
            'aggregateId',
            'seq',
            'commit',
            'at',
          ]);
          yield* exec(
            'INSERT INTO run_display ("commit", data) VALUES (?, ?)',
            [commit, JSON.stringify(body)],
          );
        }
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
      const charge = pricedUsage(event);
      // An append can contain the entire prompt or a tool's output. No
      // display or call read needs it. A run's title is counted separately
      // after its calls, so it stays out of the activation's charge index.
      if (
        (type === 'model.message' && event.payload.kind !== 'append') ||
        (charge !== null && type !== 'run.description')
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
    if (cards.length)
      yield* exec(
        `INSERT INTO call_card (aggregate, card, stage, "commit")
         SELECT e.aggregate, j.value ->> 1, j.value ->> 2, e."commit" FROM json_each(?) j
         CROSS JOIN event e ON e."commit" = j.value ->> 0
         ON CONFLICT(aggregate, card) DO NOTHING`,
        [JSON.stringify(cards)],
      );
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
  // A damaged source can invalidate more than one message, including a
  // call's result or a previous version of a restated reply. Replay each
  // affected run through the same computation as an append.
  let repaired = 0;
  const repair = Effect.gen(function* () {
    const seen = reader.damaged.size;
    if (repaired === seen) return;
    const failures = [...reader.damaged].slice(repaired);
    const owners = yield* exec(
      `SELECT DISTINCT e.aggregate FROM event e NOT INDEXED ${EVENT_JOINS}
       WHERE s.closed_by IS NULL AND ${INPUT_ROWS} AND e."commit" IN (
         SELECT value FROM json_each(?)
         UNION SELECT "commit" FROM event_blob
           WHERE inline=1 AND digest IN (SELECT value FROM json_each(?))
       )`,
      [
        ALL_INPUTS,
        JSON.stringify(failures.map(([at]) => at)),
        JSON.stringify(failures.flatMap(([, digests]) => digests)),
      ],
    );
    for (const { aggregate } of owners) {
      for (const table of Object.values(PROJECTION_TABLES).flat()) {
        const byCommit =
          table === 'model_activity' ||
          table === 'run_display' ||
          table === 'tool_effect';
        const selector = byCommit
          ? '"commit" IN (SELECT "commit" FROM event WHERE aggregate=?)'
          : 'aggregate=?';
        yield* exec(`DELETE FROM ${table} WHERE ${selector}`, [aggregate]);
      }
      let seq = 0;
      for (;;) {
        const rows = yield* exec(
          `SELECT ${RAW_COLUMNS} FROM event e ${EVENT_JOINS}
           WHERE e.aggregate=? AND e.seq>? AND ${INPUT_ROWS} ORDER BY e.seq LIMIT ?`,
          [aggregate, seq, ALL_INPUTS, PAGE_ROWS],
        );
        yield* project(yield* reader.readForProjection(rows), PROJECTION_NAMES);
        if (rows.length < PAGE_ROWS) break;
        seq = Schema.decodeUnknownSync(Schema.Int)(rows.at(-1)?.seq);
      }
    }
    if (owners.length)
      yield* exec('UPDATE history_revision SET revision=hex(randomblob(16))');
    // A failed read rolls its repair back too.
    yield* afterCommit(
      Effect.sync(() => {
        repaired = seen;
      }),
    );
  });
  return {
    repair,
    /** One catch-up step: a projection another build versioned is emptied
     *  and rebuilt; one behind `top` reads up to 1,000 rows on. Whether
     *  every projection reached `top`. */
    catchUp: Effect.fn('projections.catchUp')(function* (top: number) {
      const current = yield* states;
      const groups = new Map<number, ProjectionName[]>();
      for (const name of PROJECTION_NAMES) {
        const state = current.get(name);
        const own =
          state?.version === PROJECTORS[name].version &&
          state.inputs === inputVersions[name];
        if (own && state.through >= top) continue;
        if (!own) {
          if (state) {
            yield* Effect.logInfo(
              `Rebuilding the ${name} projection of ${path} after a change to its computation or input rows.`,
            ).pipe(withLogChannel('sessionDatabase'));
            // Removing the listing checkpoint also invalidates cursors
            // issued before this rebuild, just as a repair does.
            yield* exec('DELETE FROM projection_state WHERE name = ?', [name]);
            if (name !== 'listing' && state.inputs !== inputVersions[name])
              yield* exec(
                'UPDATE history_revision SET revision=hex(randomblob(16))',
              );
          }
          for (const table of PROJECTION_TABLES[name])
            yield* exec(`DELETE FROM ${table}`);
          yield* exec(
            'INSERT INTO projection_state (name, version, through_commit) VALUES (?, ?, 0)',
            [name, PROJECTORS[name].version],
          );
          yield* exec(
            'INSERT OR REPLACE INTO projection_inputs (name, versions) VALUES (?, ?)',
            [name, inputVersions[name]],
          );
        }
        const through = own ? state.through : 0;
        const names = groups.get(through);
        if (names) names.push(name);
        else groups.set(through, [name]);
      }
      if (!groups.size) return true;
      // Read once for every projection at the earliest checkpoint. Stop
      // at the next checkpoint so the groups advance together thereafter.
      const [[through, names], [until] = [top]] = [...groups].toSorted(
        ([a], [b]) => a - b,
      );
      // A projection not in this group covers the entire selected interval.
      // Use its compact display rows and skip private model appends.
      const columns = names.includes('listing') ? RAW_COLUMNS : EVENT_COLUMNS;
      const rows = yield* exec(
        `SELECT ${columns}
         FROM event e NOT INDEXED ${EVENT_JOINS}
         WHERE ${INPUT_ROWS} AND e."commit" > ? AND e."commit" <= ?
           ${names.includes('usage') ? '' : `AND ${MODEL_ACTIVITY}`}
         ORDER BY e."commit" LIMIT 1000`,
        [inputTypes(names), through, until],
      );
      yield* project(yield* reader.readForProjection(rows), names);
      const reached =
        rows.length < 1000
          ? until
          : Schema.decodeUnknownSync(Schema.Int)(rows.at(-1)?.commit);
      yield* advance(names, reached);
      return reached >= top;
    }),
    /** A batch just appended: every projection, caught up at open, follows
     *  it. */
    follow: Effect.fn('projections.follow')(function* (
      events: readonly SessionRow[],
    ) {
      const through = events.at(-1)?.commit;
      if (through === undefined) return;
      yield* project(events, PROJECTION_NAMES);
      yield* advance(PROJECTION_NAMES, through);
    }),
  };
}
