/**
 * What a run's record rows say, and where a row leaves the run.
 * The database and the session view apply the same rules.
 */
import {
  type RunId,
  type RunOutcome,
  type FailedTurn,
  type RunPosition,
  type SessionRow,
  factName,
} from '@shared/schemas';
import { isBackgroundChild, type RowOf, type RunRows } from './runRowsShape';

/** Keep a deleted sender in the count. Its work must not cause a report
 *  to go to the launcher or to a later run under the same id. */
export interface AskedBy {
  readonly since: readonly {
    readonly id: RunId;
    readonly current: boolean;
    /** The other project the asking run is in, by its name, and the run's
     *  identity there: `current` says nothing about it. */
    readonly project?: string;
    readonly uid?: string;
  }[];
  readonly firstEnd: boolean;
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
  { since, firstEnd }: AskedBy,
  parent: RowOf<'run.start'>['parent'],
): AskedBy['since'] {
  if (parent === null || (!firstEnd && since.length > 0)) return since;
  // Deleting a launcher also deletes its children.
  const others = since.filter(
    ({ id, project }) => project !== undefined || id !== parent.id,
  );
  if (firstEnd && !isBackgroundChild(parent)) return others;
  return [{ id: parent.id, current: true }, ...others];
}

/** The kinds a run's record reads: what a store selects to read a record.
 *  {@link recordAfter} has a case for each and for no other, which the
 *  compiler holds both ways. */
export const RECORD_ROW_TYPES = Object.freeze([
  'run.start',
  'approval.policy',
  'run.activate',
  'run.stop',
  'followup.paused',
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
  pausedAt: null,
  inputClosed: false,
  launch: null,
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
      return {
        ...record,
        activation: row,
        end: null,
        stop: null,
        pausedAt: null,
      };
    case 'run.stop':
      return {
        ...record,
        stop: row,
        pausedAt: row.reason === 'user' ? row.commit : record.pausedAt,
      };
    case 'followup.paused':
      return { ...record, pausedAt: row.commit };
    case 'run.end':
      return { ...record, end: row };
    case 'run.removed':
      return { ...record, inputClosed: true };
    case 'run.config':
      return { ...record, launch: row };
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

/** Where a run's rows leave its loop: its position, and its outcome once
 *  it ended (`RunView.standing` reads both with the process's holders). */
export interface LoopStanding {
  readonly position: RunPosition;
  readonly outcome: RunOutcome | null;
  /** The failed model call its last turn ended on, while it waits. */
  readonly failed?: FailedTurn;
}

/** The run's latest `run.position` since its latest activation: null
 *  before its first, and from each activation until its loop steps. */
export const positionSinceActivation = ({
  activation,
  position,
}: Pick<RunRows, 'activation' | 'position'>): RowOf<'run.position'> | null =>
  position !== null && (activation === null || position.seq > activation.seq)
    ? position
    : null;

/** Where a run's record leaves its loop, as {@link standingAfter} leaves it
 *  after the record's rows: ended on the end of its lifecycle, else where
 *  its loop stepped since its activation, else running once activated. */
export function loopOf(
  record: Pick<RunRows, 'activation' | 'position' | 'end'>,
): LoopStanding {
  if (record.end !== null)
    return { position: 'ready', outcome: record.end.outcome };
  const stepped = positionSinceActivation(record);
  if (stepped === null)
    return {
      position: record.activation === null ? 'ready' : 'running',
      outcome: null,
    };
  const { at, failed } = stepped.payload;
  return {
    position: at === 'waiting' ? 'waiting' : 'running',
    outcome: null,
    ...(failed && { failed }),
  };
}

/**
 * Where a lifecycle row leaves its run, or null for a row that changes
 * neither: an activation and every loop step but `waiting` put it inside a
 * turn, `waiting` between turns, and `run.end` ends it on its outcome,
 * ready for the next activation. The transcript boundary and the held chunk
 * text follow it row by row; the session view reads the same rule off the
 * run's record (`loopOf`).
 */
export function standingAfter(row: SessionRow):
  | (Omit<LoopStanding, 'failed'> & {
      /** An activation closes any streams and calls left by the previous owner. */
      readonly closesWindow: boolean;
    })
  | null {
  switch (row.type) {
    case 'run.activate':
      return { position: 'running', outcome: null, closesWindow: true };
    case 'run.position': {
      const waiting = row.payload.at === 'waiting';
      return {
        position: waiting ? 'waiting' : 'running',
        outcome: null,
        closesWindow: waiting,
      };
    }
    case 'run.end':
      return { position: 'ready', outcome: row.outcome, closesWindow: true };
    default:
      return null;
  }
}
