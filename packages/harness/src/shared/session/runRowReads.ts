/**
 * The reads of a run's rows, for every reader but the run state and the
 * session view (those apply their shared rows through `runRows.ts`): each
 * read of {@link RUN_ROW_READS} names the kinds it selects and folds those
 * rows, typed as them, into what it answers (`foldRunRows`). A run's record
 * (`RunRows`) is its record rows applied one at a time by {@link recordAfter},
 * the one statement of the record's rules, whoever reads it. Beside them: a
 * row as the decision of a request (`isRequestDecision`), and where a row
 * leaves its run (`standingAfter`, `closesRunWindow`).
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
import {
  applyRunRow,
  type BatchCopies,
  freshSharedRunRows,
  isSharedRunRow,
  type SharedRunRow,
} from './runRows';
import type { RowOf, RunRows, SharedRunRows } from './runRowsShape';

/** One read: the kinds it selects and what it makes of those rows. */
interface RowRead<K extends SessionRow['type'], A> {
  readonly kinds: readonly K[];
  readonly fold: (rows: readonly RowOf<K>[]) => A;
}

const rowRead = <const K extends SessionRow['type'], A>(
  kinds: readonly K[],
  fold: (rows: readonly RowOf<K>[]) => A,
): RowRead<K, A> => Object.freeze({ kinds: Object.freeze(kinds), fold });

/**
 * The shared rows among a run's committed rows, applied. A read of a kind
 * holds every row of it, so a contradiction or an unknown request means
 * corrupt history and throws, as `applyRunRows` rejects it.
 */
function sharedRowsFrom(rows: readonly SharedRunRow[]): SharedRunRows {
  let shared = freshSharedRunRows();
  const copies: BatchCopies = new WeakSet();
  for (const row of rows) {
    const verdict = applyRunRow(shared, row, copies);
    if (verdict.kind === 'contradiction' || verdict.kind === 'unresolved') {
      throw new Error(
        `${row.type} on ${row.aggregateId}: ${
          verdict.kind === 'unresolved'
            ? `decision names no request ${verdict.requestId}`
            : verdict.detail
        }`,
      );
    }
    if (verdict.kind === 'applied') shared = { ...shared, ...verdict.rows };
  }
  return shared;
}

/** The runs a run has taken work from, at one point of its rows. */
interface Asking {
  /** The runs whose messages it took as work since its last end. */
  readonly since: readonly RunId[];
  /** Whether it has ended before. */
  readonly ended: boolean;
}

/** {@link Asking} now, and as it stood when the run last ended (null
 *  before its first end): who that end's report was for. */
interface AskedBy extends Asking {
  readonly atEnd: Asking | null;
}

/**
 * Which runs gave a run work: the senders of the messages it took as a
 * turn's message, or as a prompt its report answered. A run's report at
 * its end and a host's notice ask nothing of it, and a person reads the
 * run itself, so none of them is counted.
 */
function askedBy(
  rows: readonly RowOf<'followup.queued' | 'followup.consumed' | 'run.end'>[],
): AskedBy {
  const senders = new Map<string, RunId>();
  let since: RunId[] = [];
  let ended = false;
  let atEnd: Asking | null = null;
  for (const row of rows) {
    if (row.type === 'run.end') {
      atEnd = { since, ended };
      ended = true;
      since = [];
    } else if (row.type === 'followup.queued') {
      const { content } = row;
      if (!('delivery' in content) && content.from.kind === 'run')
        senders.set(row.followUpId, content.from.runId);
    } else if (
      row.disposition.kind === 'turn' ||
      row.disposition.kind === 'answered'
    ) {
      const sender = senders.get(row.followUpId);
      if (sender !== undefined && !since.includes(sender)) since.push(sender);
    }
  }
  return { since, ended, atEnd };
}

/**
 * The runs a run's end reports to, from who it worked for as that end
 * commits (`asking`) and its launch (`parent`): the runs whose messages it
 * took as work since its last end, and, until its first end, the run that
 * launched it. Until that first end a launcher whose call awaits the run
 * reads the report from the call, so it is sent none. A run nobody asked
 * since (a person continued it, or a report woke it) reports to its
 * launcher: a report nobody asked for only ever goes up the line of
 * launchers, so two runs that worked for each other cannot wake each
 * other with reports forever. A task (`provenance`) has no launcher to
 * report to; the run of its project that started it hears of an end that
 * `failed`, and of no other.
 */
export function reportRecipients(
  asking: Asking,
  { parent, provenance }: Pick<RowOf<'run.start'>, 'parent' | 'provenance'>,
  failed: boolean,
): readonly RunId[] {
  if (parent === null) {
    const starter =
      failed && provenance?.kind === 'task' && provenance.from.project == null
        ? provenance.from.id
        : null;
    return starter === null || asking.since.includes(starter)
      ? asking.since
      : [...asking.since, starter];
  }
  const awaited = !asking.ended && parent.call?.awaited === true;
  const asked = asking.since.filter((id) => !awaited || id !== parent.id);
  if (awaited) return asked;
  if (asking.ended) return asked.length > 0 ? asked : [parent.id];
  return [...new Set([parent.id, ...asked])];
}

/**
 * The reads of a run's rows, by what each answers: its input (`Inbox.read`)
 * with the lifecycle that bounds it and the runs it works for, its requests, its
 * lifecycle rows, its plugin facts, its calls' results, a script's calls with their results, and its
 * positions. A store reads one through its type index and folds it
 * (`SessionLog.runRows`), so no reader names a row kind.
 */
export const RUN_ROW_READS = Object.freeze({
  input: rowRead(
    [
      'followup.queued',
      'followup.consumed',
      'run.activate',
      'run.stop',
      'run.end',
      'followup.closed',
      'run.removed',
    ],
    (rows) => {
      const { followUps, taken } = sharedRowsFrom(rows.filter(isSharedRunRow));
      const { end, stop, inputClosed } = rows.reduce(recordAfter, NO_RUN_ROWS);
      const asked = askedBy(
        rows.filter(
          (row) =>
            row.type === 'followup.queued' ||
            row.type === 'followup.consumed' ||
            row.type === 'run.end',
        ),
      );
      return { end, stop, inputClosed, followUps, taken, asked };
    },
  ),
  requests: rowRead(['request.opened', 'request.decided'], (rows) => ({
    requests: sharedRowsFrom(rows).requests,
  })),
  lifecycle: rowRead(['run.activate', 'run.end'], (lifecycles) => ({
    lifecycles,
  })),
  facts: rowRead(['plugin.fact'], (rows) => ({
    facts: Object.fromEntries(rows.map((row) => [factName(row), row])),
  })),
  results: rowRead(['tool.result'], (rows) => ({
    results: rows.map((row) => row.payload),
  })),
  script: rowRead(['script.call', 'tool.result'], (rows) => {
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

/** Read `read` over `rows`: the rows of its kinds among them, applied. */
export function foldRunRows<R extends RunRowRead>(
  read: R,
  rows: readonly SessionRow[],
): RunRowsRead<R> {
  const { kinds, fold } = RUN_ROW_READS[read];
  const selected: readonly string[] = kinds;
  // cast: the rows kept are of the read's kinds, which its fold takes;
  // TypeScript cannot tie a generic key to its own entry's parameter.
  return (fold as (rows: readonly SessionRow[]) => RunRowsRead<R>)(
    rows.filter((row) => selected.includes(row.type)),
  );
}

/** The kinds a run's record reads: what a store selects to read a record.
 *  {@link recordAfter} has a case for each and for no other, which the
 *  compiler holds both ways. */
export const RECORD_ROW_TYPES = Object.freeze([
  'run.start',
  'approval.policy',
  'run.activate',
  'run.stop',
  'run.end',
  'followup.closed',
  'run.removed',
  'run.report',
  'process.exit',
  'run.config',
  'run.position',
  'plugin.fact',
  'run.description',
] as const satisfies readonly SessionRow['type'][]);

/** The record of a run no row has said anything about. */
export const NO_RUN_ROWS: RunRows = Object.freeze({
  start: null,
  activation: null,
  end: null,
  stop: null,
  inputClosed: false,
  report: null,
  exit: null,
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
      return { ...record, start: row, grants: row.grants };
    case 'approval.policy':
      return { ...record, grants: row.snapshot };
    // A resumed run never carries the previous lifecycle's end or stop, and
    // its input is open again.
    case 'run.activate':
      return {
        ...record,
        activation: row,
        end: null,
        stop: null,
        inputClosed: false,
      };
    case 'run.stop':
      return { ...record, stop: row };
    case 'run.end':
      return { ...record, end: row };
    case 'followup.closed':
    case 'run.removed':
      return { ...record, inputClosed: true };
    case 'run.report':
      return { ...record, report: row.report };
    case 'process.exit':
      return { ...record, exit: row };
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

/** Whether `row` decides a request: what a waiter on a request reads off
 *  the tail, and what an export redacts. */
export const isRequestDecision = <R extends Pick<SessionRow, 'type'>>(
  row: R,
): row is Extract<R, { type: 'request.decided' }> =>
  row.type === 'request.decided';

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
 * view's position and outcome, the transcript boundary, the held chunk text
 * and the publisher's open streams all follow it.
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
