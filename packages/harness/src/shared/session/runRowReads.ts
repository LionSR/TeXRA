/**
 * Reads of a run's history and of its latest records. Each
 * read of {@link RUN_ROW_READS} names the kinds it selects and folds those
 * rows, typed as them, into what it answers (`SessionLog.runRows`). A run's record
 * (`RunRows`) is its record rows applied one at a time by {@link recordAfter},
 * the one statement of the record's rules, whoever reads it. Beside them:
 * where a row leaves its run (`standingAfter`, `closesRunWindow`).
 *
 * Pure: no IO, no clock, no platform, no synthetic id.
 */
import { Array as Arr, Result } from 'effect';

import {
  type RunId,
  type RunOutcome,
  type RunPosition,
  type SessionRow,
  factName,
} from '@shared/schemas';
import type { RowOf, RunRows } from './runRowsShape';

/** One read: the kinds it selects and what it makes of those rows. */
interface RowRead<K extends SessionRow['type'], A> {
  readonly kinds: readonly K[];
  readonly fold: (rows: readonly RowOf<K>[]) => A;
}

const rowRead = <const K extends SessionRow['type'], A>(
  kinds: readonly K[],
  fold: (rows: readonly RowOf<K>[]) => A,
): RowRead<K, A> => Object.freeze({ kinds: Object.freeze(kinds), fold });

/** Senders whose messages the run took as work, grouped by the end
 *  responsible for reporting back to them. */
export interface AskedBy {
  /** Since the most recent end. */
  readonly since: readonly RunId[];
  /** At the most recent end, or null before the first end. */
  readonly atEnd: readonly RunId[] | null;
}

/**
 * The runs a run's end reports to, from who it worked for as that end
 * commits (`since`) and its launch (`parent`): the runs whose messages it
 * took as work since its last end, and, until its first end, the run that
 * launched it. Until that first end a launcher whose call awaits the run
 * reads the report from the call, so it is sent none. A run nobody asked
 * since (a person continued it, or a report woke it) reports to its
 * launcher: a report nobody asked for only ever goes up the line of
 * launchers, so two runs that worked for each other cannot wake each
 * other with reports forever.
 */
export function reportRecipients(
  { since, atEnd }: AskedBy,
  parent: RowOf<'run.start'>['parent'],
): readonly RunId[] {
  if (parent === null) return since;
  if (atEnd !== null) return since.length > 0 ? since : [parent.id];
  if (parent.call?.awaited === true)
    return since.filter((id) => id !== parent.id);
  return [...new Set([parent.id, ...since])];
}

/** Reads of history by row kind. */
export const RUN_ROW_READS = Object.freeze({
  facts: rowRead(['plugin.fact'], (rows) => ({
    facts: Object.fromEntries(rows.map((row) => [factName(row), row])),
  })),
  // Updating the configuration need not change the binding. Keep the
  // latest explicit backend even when a later row only changes the model.
  binding: rowRead(['run.config'], (rows) => ({
    modelId:
      rows.findLast((row) => row.config.model != null)?.config.model ?? null,
    backend:
      rows.findLast((row) => row.binding !== undefined)?.binding?.backend ??
      null,
  })),
  toolResults: rowRead(['script.call', 'tool.result'], (rows) => {
    const [scriptCalls, results] = Arr.partition(rows, (row) =>
      row.type === 'script.call'
        ? Result.succeed(row.payload)
        : Result.fail(row.payload),
    );
    return { scriptCalls, results };
  }),
  positions: rowRead(['run.position'], (positions) => ({ positions })),
});

/** One read of a run's rows: a key of {@link RUN_ROW_READS}. */
export type RunRowRead = keyof typeof RUN_ROW_READS;

/** What read `R` answers. */
export type RunRowsRead<R extends RunRowRead> = ReturnType<
  (typeof RUN_ROW_READS)[R]['fold']
>;

/** The kinds a run's record reads: what a store selects to read a record.
 *  {@link recordAfter} has a case for each and for no other, which the
 *  compiler holds both ways. */
export const RECORD_ROW_TYPES = Object.freeze([
  'run.start',
  'approval.policy',
  'run.activate',
  'run.stop',
  'run.end',
  'run.removed',
  'run.config',
  'run.position',
  'plugin.fact',
  'run.description',
] as const satisfies readonly SessionRow['type'][]);

/** A damaged start can put a run in the history list, but cannot supply
 *  its parent, grants or budget. This mark stays in the owning process. */
export const BARE_START = Symbol('unreadable run.start');

/** The record of a run no row has said anything about. */
export const NO_RUN_ROWS: RunRows = Object.freeze({
  start: null,
  activation: null,
  end: null,
  stop: null,
  inputClosed: false,
  config: null,
  position: null,
  title: null,
  label: null,
  grants: null,
  facts: Object.freeze({}),
});

/**
 * A run's record after `row`, applied in commit order: the one statement of
 * what each record row changes, which the store's record read, the input
 * read and the session view all apply. Each field holds what the latest
 * row of a kind says and one row can start over
 * (an activation), so a run's latest row of each kind, each plugin fact and
 * each title's author gives the same record as all its rows do.
 */
export function recordAfter(record: RunRows, row: SessionRow): RunRows {
  if (!isRecordRow(row)) return record;
  switch (row.type) {
    case 'run.start':
      if (BARE_START in row) return record;
      return { ...record, start: row, grants: row.grants };
    case 'approval.policy':
      return { ...record, grants: row.snapshot };
    // A resumed run never carries the previous lifecycle's end or stop.
    case 'run.activate':
      return { ...record, activation: row, end: null, stop: null };
    case 'run.stop':
      return { ...record, stop: row };
    case 'run.end':
      return { ...record, end: row };
    case 'run.removed':
      return { ...record, inputClosed: true };
    case 'run.config':
      return { ...record, config: row.config };
    case 'run.position':
      return { ...record, position: row };
    case 'plugin.fact':
      return { ...record, facts: { ...record.facts, [factName(row)]: row } };
    // A user's title stands until the user renames again.
    case 'run.description':
      return row.by === 'user'
        ? { ...record, title: row }
        : {
            ...record,
            label: row,
            title: record.title?.by === 'user' ? record.title : row,
          };
  }
}

const RECORD_KINDS: readonly string[] = RECORD_ROW_TYPES;
const isRecordRow = (
  row: SessionRow,
): row is RowOf<(typeof RECORD_ROW_TYPES)[number]> =>
  RECORD_KINDS.includes(row.type);

/** Where a run stands: its loop position, and its outcome once it ended
 *  (`RunView` carries both). */
export interface RunStanding {
  readonly position: RunPosition;
  readonly outcome: RunOutcome | null;
}

/**
 * Where a lifecycle row leaves its run, or null for a row that changes
 * neither: an activation and every loop step but `waiting` put it inside a
 * turn, `waiting` between turns, and `run.end` ends it on its outcome,
 * ready for the next activation. The one statement of the rule: the session
 * view's position and outcome, the transcript boundary and the held chunk
 * text all follow it.
 */
export function standingAfter(row: SessionRow): RunStanding | null {
  switch (row.type) {
    case 'run.activate':
      return { position: 'running', outcome: null };
    case 'run.position':
      return {
        position: row.payload.at === 'waiting' ? 'waiting' : 'running',
        outcome: null,
      };
    case 'run.end':
      return { position: 'ready', outcome: row.outcome };
    default:
      return null;
  }
}

/** Whether the row rests or ends the run: the change that closes its run
 *  window, every open stream and every held chunk with it. */
export function closesRunWindow(row: SessionRow): boolean {
  const standing = standingAfter(row);
  return standing !== null && standing.position !== 'running';
}
