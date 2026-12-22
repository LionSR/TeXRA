/**
 * The history query contract: the tables the query store holds, as SQL,
 * with the summary the executions tool description renders. Each column is
 * filled from a decoded value (a run's call facts, the session view's
 * runs), never copied from a stored row, so the store's row encoding can
 * change behind these tables and a query never reaches a private record,
 * an envelope column or the session database.
 */

// Local imports
import { HashMap } from 'effect';
import {
  runIdentityName,
  type DisplayRow,
  type FollowUpKind,
  type RunId,
} from '@shared/schemas';
import {
  outcomeOf,
  runViewOf,
  type RunView,
  type SessionView,
  type SessionListing,
} from '@shared/session/sessionView';
import { headExcerpt } from '@utils/text/appendTail';

/**
 * The tables a history query reads and their columns, in order: the public
 * contract of `executions` `query`. A column changes meaning only with a
 * new name. `position` is load order, not the database's commit ordinal: a
 * rebuilt store renumbers it.
 */
export const HISTORY_TABLES = Object.freeze({
  runs: Object.freeze([
    'id',
    'parent_id',
    'parent_call_position',
    'kind',
    'name',
    'model',
    'description',
    'started_at',
    'status',
    'outcome',
    'cost',
    'input_tokens',
    'output_tokens',
  ] as const),
  run_tree: Object.freeze(['ancestor_id', 'id', 'depth'] as const),
  tool_calls: Object.freeze([
    'position',
    'run_id',
    'call_id',
    'script_call_id',
    'tool',
    'input',
    'status',
    'output',
    'value',
    'error',
    'issued_at',
    'started_at',
    'ended_at',
  ] as const),
  model_calls: Object.freeze([
    'position',
    'run_id',
    'invocation_id',
    'attempt',
    'model',
    'status',
    'output',
    'input_tokens',
    'output_tokens',
    'cost',
    'started_at',
    'ended_at',
  ] as const),
  messages: Object.freeze([
    'position',
    'message_id',
    'sender_id',
    'recipient_id',
    'kind',
    'text',
    'status',
    'sent_at',
    'read_at',
  ] as const),
});

/** A table's columns, `key` declared as its primary key; every other
 *  column holds the value it is given (no type affinity). */
const table = (
  name: 'runs' | 'tool_calls' | 'model_calls' | 'messages',
  key: { readonly column: string; readonly type: 'TEXT' | 'INTEGER' },
) =>
  `CREATE TABLE ${name} (${HISTORY_TABLES[name]
    .map((column) =>
      column === key.column ? `${column} ${key.type} PRIMARY KEY` : column,
    )
    .join(', ')});`;

const RUN_TREE = `
CREATE VIEW run_tree AS
WITH RECURSIVE tree(ancestor_id, id, depth) AS (
  SELECT parent_id, id, 1 FROM runs WHERE parent_id IS NOT NULL
  UNION ALL
  SELECT r.parent_id, tree.id, tree.depth + 1
  FROM tree JOIN runs r ON r.id = tree.ancestor_id
  WHERE r.parent_id IS NOT NULL
)
SELECT ancestor_id, id, depth FROM tree;
`;

const OPEN_CALL = "status IN ('running', 'unknown')";

/** Everything the store runs once, before the first row arrives. */
export const HISTORY_SCHEMA_SQL = [
  // `runs` is keyed by id, which `run_tree` joins on at every step.
  table('runs', { column: 'id', type: 'TEXT' }),
  table('tool_calls', { column: 'position', type: 'INTEGER' }),
  table('model_calls', { column: 'position', type: 'INTEGER' }),
  table('messages', { column: 'position', type: 'INTEGER' }),
  'CREATE INDEX tool_calls_call ON tool_calls(run_id, call_id);',
  'CREATE INDEX model_calls_attempt ON model_calls(run_id, invocation_id, attempt);',
  'CREATE INDEX messages_recipient ON messages(recipient_id, message_id);',
  // A new view can change only open calls. Leave completed history out of the scan.
  `CREATE INDEX open_tools ON tool_calls(run_id) WHERE ${OPEN_CALL};`,
  `CREATE INDEX open_models ON model_calls(run_id) WHERE ${OPEN_CALL};`,
  `CREATE TRIGGER remove_calls AFTER DELETE ON runs BEGIN
    DELETE FROM tool_calls WHERE run_id = OLD.id;
    DELETE FROM model_calls WHERE run_id = OLD.id;
    DELETE FROM messages WHERE recipient_id = OLD.id;
  END;`,
  RUN_TREE,
].join('\n');

/** One `SELECT`, `WITH` or `VALUES` statement, or an `EXPLAIN` of one, read
 *  with its comments and quoted text blanked so neither can hide structure.
 *  An `EXPLAIN` of anything else is refused: SQLite applies some pragmas
 *  (`query_only` among them) when a statement is prepared, explained or not. */
export function statementRejection(sql: string): string | null {
  const shape = sql.replaceAll(
    /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'?|"(?:[^"]|"")*"?|`[^`]*`?|\[[^\]]*\]?/g,
    ' ',
  );
  if (
    !/^\s*(?:explain\s+(?:query\s+plan\s+)?)?(?:select|with|values)\b/i.test(
      shape,
    )
  ) {
    return 'Only a read is allowed: one SELECT, WITH or VALUES statement, or an EXPLAIN of one.';
  }
  if (shape.trim().replace(/;\s*$/, '').includes(';')) {
    return 'Send one statement per query; this one has more than one.';
  }
  return null;
}

/** The longest text value the store holds whole: a longer one, a large
 *  tool output most often, is cut to this many characters and marked with
 *  how many it left out, so a long history stays within the store's
 *  memory. */
const HISTORY_TEXT_LIMIT = 16 * 1024;
/** `value`, or a text value past {@link HISTORY_TEXT_LIMIT} cut to it. */
export const cutText = <T>(value: T): T | string =>
  typeof value === 'string' ? headExcerpt(value, HISTORY_TEXT_LIMIT) : value;
/** The longest JSON cell the store holds whole, after its text values are
 *  cut: a longer one (many values, a large object) keeps only its length. */
const HISTORY_JSON_LIMIT = 64 * 1024;
/** `value` as a JSON cell, its long texts cut; `null` when absent. */
export const cutJson = (value: unknown): string | null => {
  if (value === undefined) return null;
  const json = JSON.stringify(value, (_key, inner: unknown) => cutText(inner));
  return json.length > HISTORY_JSON_LIMIT
    ? JSON.stringify({ cut: json.length })
    : json;
};

/** The row a call's intent and result update: its latest issue under that
 *  id in its run, as a provider may reuse a call id in a later turn. */
const LATEST_CALL =
  'SELECT max(position) FROM tool_calls WHERE run_id = :run_id AND call_id = :call_id';
/** What an open call is: running while its run is live, otherwise its
 *  result is unknown (its body may have run with nothing recorded). */
const OPEN_STATUS = `CASE WHEN EXISTS
  (SELECT 1 FROM runs WHERE id = run_id AND status IN ('running', 'waiting'))
  THEN 'running' ELSE 'unknown' END`;

/** A value a history column holds. */
type Value = string | number | null;

/** What each of the store's writes binds, by parameter name. */
interface HistoryParams {
  readonly toolCall: {
    readonly position: number;
    readonly run_id: string;
    readonly call_id: string;
    readonly script_call_id: string | null;
    readonly tool: string;
    readonly input: Value;
    readonly issued_at: string;
  };
  readonly toolStart: {
    readonly started_at: string;
    readonly run_id: string;
    readonly call_id: string;
  };
  readonly toolEnd: {
    readonly status: string;
    readonly output: Value;
    readonly value: Value;
    readonly error: Value;
    readonly ended_at: string;
    readonly run_id: string;
    readonly call_id: string;
  };
  readonly modelAttempt: {
    readonly run_id: string;
    readonly invocation_id: string;
    readonly attempt: number;
    readonly model: string;
    readonly started_at: string;
  };
  readonly modelEnd: {
    readonly status: 'completed' | 'retired';
    readonly output: Value;
    readonly input_tokens: number | null;
    readonly output_tokens: number | null;
    readonly cost: number | null;
    readonly ended_at: string;
    readonly run_id: string;
    readonly invocation_id: string;
    readonly attempt: number;
  };
  readonly message: {
    readonly message_id: string;
    readonly sender_id: string | null;
    readonly recipient_id: string;
    readonly kind: FollowUpKind;
    readonly text: Value;
    readonly sent_at: string;
  };
  readonly messageTaken: {
    readonly status: 'read' | 'dropped';
    readonly read_at: string | null;
    readonly recipient_id: string;
    readonly message_id: string;
  };
  readonly removeRun: { readonly run_id: string };
  readonly run: Readonly<Record<(typeof HISTORY_TABLES.runs)[number], Value>>;
  readonly openTools: Readonly<Record<never, never>>;
  readonly openModels: Readonly<Record<never, never>>;
}

/** The store's writes, by the name an append op carries: calls are added as
 *  their facts arrive, changed runs are written, and open calls are
 *  checked against the new status of their run. Each binds its `HistoryParams` by name. */
export const HISTORY_WRITE_SQL: Readonly<Record<keyof HistoryParams, string>> =
  Object.freeze({
    toolCall: `INSERT INTO tool_calls
    (position, run_id, call_id, script_call_id, tool, input, status, issued_at)
    VALUES (:position, :run_id, :call_id, :script_call_id, :tool, :input,
    'pending', :issued_at)`,
    toolStart: `UPDATE tool_calls SET status = 'running',
    started_at = :started_at WHERE position = (${LATEST_CALL})`,
    toolEnd: `UPDATE tool_calls SET status = :status,
    output = :output, value = :value, error = :error, ended_at = :ended_at
    WHERE position = (${LATEST_CALL})`,
    modelAttempt: `INSERT INTO model_calls
    (run_id, invocation_id, attempt, model, status, started_at)
    SELECT :run_id, :invocation_id, :attempt, :model, 'running', :started_at
    WHERE NOT EXISTS (SELECT 1 FROM model_calls WHERE run_id = :run_id
      AND invocation_id = :invocation_id AND attempt = :attempt)`,
    modelEnd: `UPDATE model_calls SET status = :status, output = :output,
    input_tokens = :input_tokens,
    output_tokens = :output_tokens, cost = :cost, ended_at = :ended_at
    WHERE run_id = :run_id AND invocation_id = :invocation_id
    AND attempt = :attempt`,
    message: `INSERT INTO messages
    (message_id, sender_id, recipient_id, kind, text, status, sent_at)
    VALUES (:message_id, :sender_id, :recipient_id, :kind, :text, 'unread',
    :sent_at)`,
    messageTaken: `UPDATE messages SET status = :status, read_at = :read_at
    WHERE recipient_id = :recipient_id AND message_id = :message_id`,
    removeRun: 'DELETE FROM runs WHERE id = :run_id',
    run: `INSERT INTO runs (${HISTORY_TABLES.runs.join(', ')})
    VALUES (${HISTORY_TABLES.runs.map((column) => `:${column}`).join(', ')})
    ON CONFLICT(id) DO UPDATE SET ${HISTORY_TABLES.runs
      .filter((column) => column !== 'id')
      .map((column) => `${column} = excluded.${column}`)
      .join(', ')}`,
    openTools: `UPDATE tool_calls SET status = ${OPEN_STATUS}
    WHERE ${OPEN_CALL}`,
    openModels: `UPDATE model_calls SET status = ${OPEN_STATUS}
    WHERE ${OPEN_CALL}`,
  });

/** One write: its `HISTORY_WRITE_SQL` statement and the values it binds. */
export type HistoryWrite = {
  [K in keyof HistoryParams]: {
    readonly statement: K;
    readonly params: HistoryParams[K];
  };
}[keyof HistoryParams];

/** The positions the store's `tool_calls` rows are inserted at: one per
 *  issued call, so a provider's reused call id never shares one. */
export interface CallPositions {
  last: number;
  readonly byRun: Map<string, Map<string, number>>;
}

/** What the history process already holds. */
export interface HistoryProjection {
  view?: Pick<SessionView, 'cursor'> & Pick<SessionListing, 'runs' | 'local'>;
  readonly calls: CallPositions;
}

/** Delete old runs before writing a replacement's calls. Read parent
 * positions only after the new calls have been assigned theirs. */
export function runWrites(
  view: NonNullable<HistoryProjection['view']>,
  store: HistoryProjection,
  recent: readonly DisplayRow[] | undefined,
) {
  const previous = store.view;
  const previousPosition = store.calls.last;
  const { runs, local } = view;
  const removals: HistoryWrite[] = [];
  let touched: Set<RunId> | undefined;
  if (previous && recent) {
    // The publisher still holds every change since this store's last read.
    // A card can reach a child whose start was already in the listing.
    touched = new Set<RunId>();
    const parents = new Set<RunId>();
    for (const row of recent) {
      touched.add(row.aggregateId);
      if (row.type === 'run.removed') {
        for (const id of row.runIds) {
          touched.add(id);
          // A surviving child is now a root.
          for (const child of runViewOf(previous, id)?.childIds ?? [])
            touched.add(child);
        }
      }
      if (row.type === 'tool.start') parents.add(row.aggregateId);
    }
    for (const id of parents)
      for (const child of runViewOf(view, id)?.childIds ?? [])
        touched.add(child);
    if (previous.local !== local) {
      for (const id of previous.local.keys()) touched.add(id);
      for (const id of local.keys()) touched.add(id);
    }
  }
  let candidates: Iterable<RunView> = HashMap.values(runs);
  if (previous) {
    // A gap can contain a deletion the store has already collected.
    const changed: RunView[] = [];
    for (const id of touched ?? HashMap.keys(previous.runs)) {
      const current = runViewOf(view, id);
      const old = runViewOf(previous, id);
      if (old && old.createdAt !== current?.createdAt) {
        store.calls.byRun.delete(id);
        removals.push({ statement: 'removeRun', params: { run_id: id } });
      }
      if (touched && current) changed.push(current);
    }
    if (touched) candidates = changed;
  }
  return {
    removals,
    *updates(): Generator<HistoryWrite> {
      for (const run of candidates) {
        const parentPosition =
          run.parentId === null || run.launch?.card == null
            ? null
            : (store.calls.byRun.get(run.parentId)?.get(run.launch.card) ??
              null);
        // Even an unchanged view may now name a call issued since the previous
        // query.
        if (
          runViewOf(previous, run.id) === run &&
          (parentPosition ?? 0) <= previousPosition
        )
          continue;
        // Every cell is cut as the store holds it: a run's texts may be long.
        const params: HistoryParams['run'] = {
          id: cutText(run.id),
          parent_id: cutText(run.parentId),
          parent_call_position: parentPosition,
          kind: cutText(run.identity.kind),
          name: cutText(runIdentityName(run.identity)),
          model: cutText(run.modelLabel === null ? null : run.model),
          description: cutText(run.description),
          started_at: new Date(run.launchedAt).toISOString(),
          status: cutText(run.standing.kind),
          outcome: cutText(outcomeOf(run)),
          cost: run.usage.cost,
          input_tokens: run.usage.inputTokens,
          output_tokens: run.usage.outputTokens,
        };
        yield { statement: 'run', params };
      }
      yield { statement: 'openTools', params: {} };
      yield { statement: 'openModels', params: {} };
    },
  };
}

/** What the tool description tells the model it can query. */
export const HISTORY_VIEW_SUMMARY = `- runs(${HISTORY_TABLES.runs.join(', ')}) - one row per run of this session. status is 'created', 'running', 'waiting', 'interrupted' (not ended, and no live process holds it) or 'ended'; outcome ('completed', 'failed', 'cancelled') is set only when ended. parent_id is NULL for a top-level or detached run; parent_call_position (NULL when parent_id is) is the position of the parent's tool call that launched it (join tool_calls ON tool_calls.position = runs.parent_call_position for its input and result). cost/tokens are the run's own model calls so far.
- run_tree(${HISTORY_TABLES.run_tree.join(', ')}) - every ancestor of every run; depth 1 is the direct parent.
- tool_calls(${HISTORY_TABLES.tool_calls.join(', ')}) - one row per tool call a model turn or a script issued; script_call_id is the issuing script call (NULL for a model's call). input and value are JSON text (value: the structured result a script reads). status is 'pending' (its body has not started), 'running', 'unknown' (its body started and its run stopped with no result recorded: it may or may not have taken effect), or how it ended: 'executed', 'failed', 'skipped'. output is an executed call's text, error a failed one's, or why a skipped one did not run.
- model_calls(${HISTORY_TABLES.model_calls.join(', ')}) - one row per answered request or accepted background job. attempt counts tries of one invocation, including sends that failed before acceptance and have no row. status is 'running' (accepted background work), 'unknown' (its run stopped with no answer recorded), 'completed' or 'retired' (the provider confirmed cancellation or observation failed). A retired job may still be running at the provider. started_at is when a background request was accepted. A foreground request records only its answer, so its started_at equals ended_at. output is a completed request's reply text. A compaction's summary call is not listed. Its cost is on the run's history as the edit that landed it.
- messages(${HISTORY_TABLES.messages.join(', ')}) - one row per message queued on a run after its start. kind is 'message' (sender_id is the run that sent it), 'report' (the result of sender_id, a run it started or asked), 'user' (typed by the person) or 'note' (the run's own, for a later time); sender_id is NULL for the last two. text is what the person sees of it: a report's is a summary, and /executions/<sender_id> has it whole. status is 'unread', 'read' or 'dropped' (taken back unread); read_at is when the run took it. Join runs on sender_id or recipient_id for their names.
Read only: a write or a second statement is refused. Times are ISO-8601 UTC text. Within a run, position is issue order. A text value longer than ${HISTORY_TEXT_LIMIT} characters is stored cut to its first ${HISTORY_TEXT_LIMIT}, followed by ' [... N characters elided ...]', N the characters left out; a JSON cell still longer than ${HISTORY_JSON_LIMIT} characters is stored as {"cut": N}.`;
