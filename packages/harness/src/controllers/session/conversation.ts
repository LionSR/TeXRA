/**
 * The conversation is numbered in transcript order. Store the position of
 * each visible message and where to read it, never another copy of its text.
 * A tool occupies a stable position even if another tool finishes first,
 * a wait cuts it or a resume reopens it.
 */
import { Array as Arr, Effect, Schema, absurd } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

import {
  toJsonValue,
  MESSAGE_TYPES,
  ROW_KINDS,
  type ExportNode,
  type RunId,
  type SessionRow,
  type ToolCallStatus,
  TOOL_CALL_STATUS,
  type ToolCallLog,
} from '@shared/schemas';
import type { RunReads } from '@shared/session/database';
import { standingAfter } from '@shared/session/runRowReads';
import {
  emptyTranscript,
  open,
  slotRow,
  rememberSlot,
  type RowState,
  type TranscriptWork,
} from '@shared/session/transcriptState';
import {
  coldTranscriptWork,
  recordTranscriptEvent,
} from '@shared/session/transcriptUpdate';
import {
  PREVIEW_MESSAGE_LIMIT,
  PREVIEW_TEXT_LIMIT,
  messageAddress,
  messageExcerpt,
  stringifyConversationValue,
} from '@shared/transcript/conversationFormat';
import { CUT_BY_RUN_END_NOTE } from '@shared/transcript/transcriptRow';
import { formatToolResultAsText } from '@tools/core/toolResultText';

import { ANSWER_COLUMNS, EVENT_COLUMNS, EVENT_JOINS } from './rowCodec';
import {
  CARD_HISTORY_TYPES,
  PAGE_ROWS,
  displayParts,
  type RowReader,
} from './rowReader';
import { StoreCheckFailed } from './storeAside';
import { THINKING_ROLE } from './storeSchema';
import type { StoreConnection } from './storeConnection';

/** The events that can change a conversation, including card boundaries. */
export const CONVERSATION_TYPES = Object.freeze([
  ...CARD_HISTORY_TYPES,
  'log',
  'tool.start',
  'tool.end',
] as const satisfies readonly SessionRow['type'][]);
// The log kinds that carry only diagnostics. Filter their bodies before
// inflation on a rebuild. A log this build cannot read still gets reported.
const DIAGNOSTICS = new Set<string>([
  MESSAGE_TYPES.DEFAULT,
  MESSAGE_TYPES.PROGRESS_STATUS,
  MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY,
  MESSAGE_TYPES.CONTEXT_MANAGEMENT,
  MESSAGE_TYPES.ERROR,
]);
export const CONVERSATION_LOGS = `CASE
  WHEN e.type = 'log' AND e.version = ${ROW_KINDS.log.version} AND json_valid(e.data)
  THEN CASE
    WHEN json_type(e.data) = 'object' AND json_type(e.data, '$.messageType') IS NULL THEN 0
    ELSE (e.data ->> '$.messageType' IN (SELECT value FROM json_each('${JSON.stringify([...DIAGNOSTICS])}'))) IS NOT TRUE
  END
  ELSE 1 END`;
const INPUTS = new Set<SessionRow['type']>(CONVERSATION_TYPES);

const USER = 0;
const ASSISTANT = 1;
const OTHER = 2;
const DISPLAY_ROLES = [USER, ASSISTANT, OTHER] as const;
type MessageRole = (typeof DISPLAY_ROLES)[number] | typeof THINKING_ROLE;

/** Decide membership and preview visibility from the transcript row.
 * Build the export value only for a selected message. */
function message(
  slot: Exclude<RowState, { kind: 'tool' }>,
  state: TranscriptWork,
): { readonly role: MessageRole; readonly read: () => ExportNode } | undefined {
  const row = slotRow(slot, state);
  switch (row?.kind) {
    case 'user':
      if (!row.text.full) return;
      return {
        role: row.attachments.length || /\S/.test(row.text.full) ? USER : OTHER,
        read: () => ({
          kind: 'user-message',
          ...(row.sender
            ? { from: row.sender }
            : row.source
              ? { from: messageAddress(row.source) }
              : {}),
          parts: [
            { type: 'text', text: row.text.full },
            ...row.attachments.map((attachmentType) => ({
              type: 'attachment' as const,
              attachmentType,
            })),
          ],
        }),
      };
    case 'assistant':
      return {
        role: ASSISTANT,
        read: () => ({ kind: 'assistant-text', text: row.text.full }),
      };
    case 'thinking':
      return {
        role: THINKING_ROLE,
        read: () => ({ kind: 'thinking', text: row.text.full }),
      };
    case 'webSearch': {
      const { query } = row;
      return query
        ? { role: OTHER, read: () => ({ kind: 'web-search', query }) }
        : undefined;
    }
    case undefined:
    case 'error':
    case 'contextManagement':
    case 'progressStatus':
    case 'compactionActivity':
    case 'log':
    case 'tool':
      return;
    default:
      return absurd(row);
  }
}

/** An index update needs only to know if a result exists. Format it
 * only when a reader selects this particular result. */
function resultOf(
  result: ToolCallLog['result'],
  log: Pick<ToolCallLog, 'error' | 'output' | 'summary'> | undefined,
): (() => ExportNode) | undefined {
  if (result !== undefined)
    return () => ({
      kind: 'tool-result',
      text: formatToolResultAsText(result),
      ...(result.status === 'executed' &&
        result.value !== undefined && { value: result.value }),
    });
  const stated =
    log?.error ?? (log?.output !== undefined ? log.output : log?.summary);
  if (stated === undefined) return;
  return () => ({
    kind: 'tool-result',
    text:
      typeof stated === 'string' ? stated : stringifyConversationValue(stated),
  });
}

// The first two positions are a message and its possible result. The
// third marks a run boundary. Only entries with a role are numbered.
// A log is its own source. A response or tool can move to a new source
// without changing position. A cut result has no source event.
const MESSAGE = 0;
const RESULT = 1;
const STANDING = 2;
interface Location {
  readonly commit: number;
  readonly ordinal: number;
  readonly slot?: string;
  readonly part: typeof MESSAGE | typeof RESULT | typeof STANDING;
  readonly source?: number;
  readonly role?: MessageRole;
  readonly status?: ToolCallStatus | 'cut' | 'closed' | 'running';
  readonly name?: string;
}
// Keep arbitrary plugin identifiers and names in their JSON spelling.
// SQLite's ->> decodes escapes through UTF-8 before JavaScript can read them.
const IndexedString = Schema.fromJsonString(Schema.String);
const priorSlots = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Union([
      Schema.Struct({
        batch: Schema.Int,
        status: Schema.Literals(['closed', 'running']),
      }),
      Schema.Struct({
        batch: Schema.Int,
        slot: IndexedString,
        source: Schema.Int,
        at: Schema.Int,
        status: Schema.Literals([
          ...Object.values(TOOL_CALL_STATUS),
          'cut',
        ] as const),
        name: IndexedString,
      }),
    ]),
  ),
);
const previous = (
  index: string,
) => `SELECT a."commit" AS batch, c.slot, c.status, c.name, c.source, e.at
  FROM json_each(?) j
  CROSS JOIN event a ON a."commit"=j.value ->> 0
  CROSS JOIN conversation_part c INDEXED BY ${index} ON c.aggregate=a.aggregate
  CROSS JOIN event e ON e."commit"=c.first`;
// New positions enter in commit order, including the cards collected
// separately. A restatement updates its first position in place.
const SAVE = `INSERT INTO conversation_part (aggregate, first, ordinal, slot, part, source, role, status, name)
  SELECT e.aggregate, e."commit", j.value ->> 'ordinal', j.value -> 'slot',
    j.value ->> 'part', j.value ->> 'source', j.value ->> 'role', j.value ->> 'status', j.value -> 'name'
  FROM json_each(?) j CROSS JOIN event e ON e."commit" = j.value ->> 'commit'
  ORDER BY e."commit"
  ON CONFLICT(aggregate, slot, part) WHERE slot IS NOT NULL DO UPDATE SET
    source = excluded.source, role = excluded.role, status = excluded.status, name = excluded.name
  WHERE excluded.part <> ${MESSAGE} OR excluded.role IS NOT NULL`;

// Closing many calls can change many earlier blocks at once. Between
// consecutive changes every count shifts by the same running sum. If
// the sum returns to zero, only the change itself needs clearing.
const RENUMBER = `WITH ranges AS (
  SELECT aggregate, start,
    lead(start-1, 1, ${Number.MAX_SAFE_INTEGER}) OVER blocks AS through,
    sum(delta) OVER blocks AS shift, sum(shown_delta) OVER blocks AS shown_shift
  FROM conversation_counts INDEXED BY conversation_counts_deltas WHERE delta<>0 OR shown_delta<>0
  WINDOW blocks AS (PARTITION BY aggregate ORDER BY start)
)
UPDATE conversation_counts AS b SET skipped=skipped+r.shift,
  shown=shown+r.shown_shift, delta=0, shown_delta=0
FROM ranges r WHERE b.aggregate=r.aggregate
  AND b.start BETWEEN r.start AND iif(r.shift=0 AND r.shown_shift=0, r.start, r.through)`;

/**
 * Continue the same transcript reducer over this batch with just the slots
 * that can change. Restore cards named directly and outstanding ones a
 * lifecycle boundary could close. Other messages keep their first position
 * in SQLite even if a response restates its text.
 */
export const indexConversation = Effect.fnUntraced(function* (
  events: readonly SessionRow[],
  exec: StoreConnection['exec'],
) {
  const rows = events
    .filter((row) =>
      row.type === 'log'
        ? !DIAGNOSTICS.has(row.messageType ?? MESSAGE_TYPES.DEFAULT)
        : INPUTS.has(row.type),
    )
    .flatMap((row) => displayParts(row, () => ({ input: null })));
  if (!rows.length) return;
  const runs = Map.groupBy(rows, (row) => row.aggregateId);
  const touched: [number, string, number][] = [];
  const closing: [number][] = [];
  for (const events of runs.values()) {
    if (events.every((e) => e.type === 'log' || e.type === 'response'))
      continue;
    // The first commit ties these rows to their run, including when a
    // later run takes the same logical id.
    const batch = events[0].commit;
    touched.push([batch, '', STANDING]);
    const cards = new Set<string>();
    for (const e of events)
      if (e.type === 'tool.start' || e.type === 'tool.end') cards.add(e.logId);
    for (const key of cards) touched.push([batch, key, MESSAGE]);
    if (events.some((event) => standingAfter(event)?.closesWindow))
      closing.push([batch]);
  }
  const held = touched.length
    ? yield* exec(
        `${previous('conversation_slots')} WHERE c.slot=j.value -> 1 AND c.part=j.value ->> 2 AND c.status IS NOT NULL
     UNION ALL ${previous('conversation_open')} WHERE c.status='in_progress'`,
        [JSON.stringify(touched), JSON.stringify(closing)],
      )
    : [];
  const prior = Map.groupBy(priorSlots(held), (entry) => entry.batch);
  const updates: Location[] = [];
  for (const events of runs.values()) {
    const batch = events[0].commit;
    const state = coldTranscriptWork();
    const { ix } = state;
    for (const priorSlot of prior.get(batch) ?? []) {
      if (!('slot' in priorSlot)) ix.closed = priorSlot.status === 'closed';
      else {
        const { slot, status, source, name, at } = priorSlot;
        rememberSlot(ix, {
          kind: 'tool',
          inputCommit: source,
          base: open({ ix, at }, slot),
          log: {
            toolName: name,
            status: status === 'cut' ? TOOL_CALL_STATUS.FAILED : status,
          },
          call: status === 'cut' ? { cutByRunEnd: true } : {},
        });
      }
    }
    // A batch can contain a whole turn or many progress updates. Write
    // just the final state of each affected card at its first position.
    const cards = new Map<
      string,
      { first: number; last: number; slot: Extract<RowState, { kind: 'tool' }> }
    >();
    const closed = ix.closed;
    let transcript = emptyTranscript();
    for (const event of events) {
      const { commit } = event;
      const { written, next } = recordTranscriptEvent(transcript, state, event);
      transcript = next;
      for (const slot of written) {
        const { id: key, seqNo: ordinal } = slot.base;
        if (slot.kind === 'tool') {
          cards.set(key, {
            first: cards.get(key)?.first ?? commit,
            last: commit,
            slot,
          });
          continue;
        }
        const node = message(slot, state);
        // Let SQLite keep the earliest position when a response restates
        // its text. An absent part keeps its own earlier source.
        ix.slots.delete(key);
        const response = event.type === 'response';
        if (!node && !response) continue;
        updates.push({
          commit,
          part: MESSAGE,
          ...(response
            ? { ordinal, slot: key, source: commit }
            : { ordinal: 0 }),
          role: node?.role,
        });
      }
    }
    if (closed !== ix.closed)
      updates.push({
        commit: batch,
        ordinal: 0,
        slot: '',
        part: STANDING,
        status: ix.closed ? 'closed' : 'running',
      });
    for (const { first, last, slot } of cards.values()) {
      const cut = slot.call.cutByRunEnd;
      const result = !cut && resultOf(slot.log.result, slot.log) !== undefined;
      const at = {
        commit: first,
        ordinal: slot.base.seqNo,
        slot: slot.base.id,
      };
      updates.push(
        {
          ...at,
          part: MESSAGE,
          source: slot.inputCommit,
          role: OTHER,
          name: slot.log.toolName,
          status: cut ? 'cut' : slot.log.status,
        },
        {
          ...at,
          part: RESULT,
          source: result ? last : undefined,
          role: cut || result ? USER : undefined,
        },
      );
    }
  }
  if (!updates.length) return;
  yield* exec(SAVE, [JSON.stringify(updates)]);
  // Logs only append and a run boundary carries no message.
  if (updates.some((row) => row.slot !== undefined && row.part !== STANDING))
    yield* exec(RENUMBER);
});

const pageStart = Schema.decodeUnknownSync(
  Schema.Struct({
    aggregate: Schema.Int,
    size: Schema.Int,
    start: Schema.Int,
    skipped: Schema.Int,
  }),
);
const MessageSource = Schema.Struct({
  slot: Schema.NullOr(IndexedString),
  source: Schema.NullOr(Schema.Int),
  name: Schema.NullOr(IndexedString),
});
type SelectedMessage = typeof MessageSource.Type & { node?: ExportNode };
const selected = Schema.decodeUnknownSync(Schema.Array(MessageSource));
const excerpts = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      ...MessageSource.fields,
      position: Schema.Int,
      size: Schema.Int,
    }),
  ),
);
const OWNER = `WHERE c.aggregate=(SELECT id FROM event_sequence WHERE kind='run'
    AND logical_id=? AND closed_by IS NULL)`;
// The role index is already in position order for each role. Merge just
// the keys for the visible roles, then look up only the requested page.
// In particular, two answers can be separated by any number of hidden
// rows without walking those rows or issuing another query.
const VISIBLE_POSITIONS = DISPLAY_ROLES.map(
  (
    role,
  ) => `SELECT first, ordinal, part FROM conversation_part INDEXED BY conversation_replies
    WHERE aggregate=?1 AND role=${role} AND first>=?2`,
).join(' UNION ALL ');
// The last block gives the total. For a page, skip all the blocks
// before its first message and walk only the offset within its block.
function pageQueries(count: 'skipped' | 'shown') {
  const role =
    count === 'skipped' ? 'role IS NOT NULL' : `role <> ${THINKING_ROLE}`;
  // A display page names a call without reading its arguments.
  const source = count === 'shown' ? 'iif(name IS NULL,source,NULL)' : 'source';
  const fields = `name,iif(part=${RESULT},NULL,slot) AS slot,
    iif(slot IS NULL,first,${source}) AS source`;
  const size = `(SELECT b.${count} + (SELECT count(*) FROM conversation_part
      WHERE aggregate=b.aggregate AND first>=b.start AND ${role})
    FROM conversation_counts b WHERE b.aggregate=c.aggregate ORDER BY b.start DESC LIMIT 1)`;
  return {
    fields,
    size,
    columns: count === 'shown' ? ANSWER_COLUMNS : EVENT_COLUMNS,
    start: `SELECT c.aggregate, c.start, c.${count} AS skipped, ${size} AS size
      FROM conversation_counts c ${OWNER} AND c.${count}<=?
      ORDER BY c.${count} DESC, c.start DESC LIMIT 1`,
    page:
      count === 'shown'
        ? `SELECT ${fields} FROM (
          ${VISIBLE_POSITIONS} ORDER BY first, ordinal, part LIMIT ?3 OFFSET ?4
        ) CROSS JOIN conversation_part USING (first, ordinal, part)
        WHERE aggregate=?1 ORDER BY first, ordinal, part`
        : `SELECT ${fields} FROM conversation_part
        WHERE aggregate=? AND ${role} AND first>=?
        ORDER BY first, ordinal, part LIMIT ? OFFSET ?`,
  };
}
const EXPORT = pageQueries('skipped');
const DISPLAY = pageQueries('shown');
const TAIL = `FROM conversation_part c INDEXED BY conversation_replies ${OWNER} AND role=?
  ORDER BY first DESC, ordinal DESC, part DESC LIMIT ?`;
// A preview needs the one-based position within the full export.
const EXCERPT = `SELECT ${EXPORT.fields}, ${EXPORT.size} AS size, (
  SELECT b.skipped + (SELECT count(role) FROM conversation_part
    WHERE aggregate=b.aggregate AND first>=b.start
      AND (first,ordinal,part)<=(c.first,c.ordinal,c.part))
  FROM conversation_counts b WHERE b.aggregate=c.aggregate AND b.start<=c.first
  ORDER BY b.start DESC LIMIT 1) AS position ${TAIL}`;

/** One snapshot for an index selection, its count and the original rows
 * selected by it. A body shared by two calls is decoded only once. */
export function conversationReads(
  { exec, snapshot }: Pick<StoreConnection, 'exec' | 'snapshot'>,
  reader: RowReader,
  repair: Effect.Effect<void, SqlError>,
): Pick<
  RunReads,
  'conversation' | 'readMessages' | 'conversationPreview' | 'latestReply'
> {
  // A display read can discover damage first. If this selection finds
  // a new unreadable source, repeat the complete query once so counts,
  // offsets and the choice of the latest reply all refer to the same rows.
  const indexed = <A>(query: Effect.Effect<A, SqlError | StoreCheckFailed>) =>
    snapshot(
      Effect.suspend(() => {
        const before = reader.damaged.size;
        const selected = query.pipe(
          Effect.catchTag('StoreCheckFailed', (error) =>
            reader.damaged.size === before
              ? Effect.fail(error)
              : Effect.andThen(repair, query),
          ),
        );
        return before ? Effect.andThen(repair, selected) : selected;
      }),
    );
  const messages = Effect.fnUntraced(function* (
    id: RunId,
    picks: readonly SelectedMessage[],
    columns: string,
  ) {
    if (!picks.length) return [];
    // The selected messages are local to this read. Fill them in source
    // order and return them in their original page order.
    // A response opens several independent slots. A log and a result
    // are the sole message of their kind at their source commit.
    const wanted = new Map<string | number, SelectedMessage>();
    const commits = new Set<number>();
    for (const pick of picks) {
      if (pick.source === null) {
        pick.node =
          pick.name === null
            ? { kind: 'tool-result', text: CUT_BY_RUN_END_NOTE }
            : { kind: 'tool-call', name: pick.name, input: undefined };
      } else {
        wanted.set(pick.slot ?? pick.source, pick);
        commits.add(pick.source);
      }
    }
    // A full export may name thousands of compressed source events. Bound
    // the raw rows and inflated strings held alongside its output.
    for (const batch of Arr.chunksOf([...commits], PAGE_ROWS)) {
      const rows = yield* exec(
        `SELECT ${columns} FROM json_each(?) j
        CROSS JOIN event e ON e."commit" = j.value ${EVENT_JOINS}
        WHERE s.kind='run' AND s.logical_id=? AND s.closed_by IS NULL`,
        [JSON.stringify(batch), id],
      );
      const state = coldTranscriptWork();
      const empty = emptyTranscript();
      for (const event of yield* reader.read(rows)) {
        const { commit } = event;
        const parts = displayParts(event, (id, _, readInput) =>
          wanted.get(id)?.source === commit
            ? { input: toJsonValue(readInput()) }
            : undefined,
        );
        for (const row of parts) {
          if (row.type === 'tool.start' || row.type === 'tool.end') {
            const call = wanted.get(row.logId);
            if (call?.source === commit && call.name !== null) {
              const input =
                row.type === 'tool.start' ? row.input : row.log?.input;
              call.node = {
                kind: 'tool-call',
                name: call.name,
                input: input ?? {},
              };
            }
            if (row.type === 'tool.end') {
              const result = wanted.get(commit);
              if (result) result.node = resultOf(row.result, row.log)?.();
            }
            continue;
          }
          const { written } = recordTranscriptEvent(empty, state, row);
          for (const slot of written) {
            if (slot.kind === 'tool') continue;
            const pick = wanted.get(row.type === 'log' ? commit : slot.base.id);
            if (pick?.source === commit)
              pick.node = message(slot, state)?.read();
          }
        }
      }
    }
    const nodes: ExportNode[] = [];
    for (const { node, source } of picks) {
      if (!node)
        return yield* new StoreCheckFailed({
          message: `Missing conversation source at commit ${source}`,
        });
      nodes.push(node);
    }
    return nodes;
  });
  const readPage = Effect.fnUntraced(function* (
    id: RunId,
    range: Parameters<RunReads['conversation']>[1],
    queries: typeof EXPORT,
  ) {
    const from = range === 'all' ? 0 : range.offset;
    const [row] = yield* exec(queries.start, [id, from]);
    if (!row) return { count: 0, offset: 0, messages: [] };
    const { aggregate, size, start, skipped } = pageStart(row);
    const offset = Math.min(from, size);
    const limit = range === 'all' ? size : Math.min(range.limit, size - offset);
    if (!limit) return { count: size, offset, messages: [] };
    const picks = selected(
      yield* exec(queries.page, [aggregate, start, limit, offset - skipped]),
    );
    if (picks.length !== limit)
      return yield* new StoreCheckFailed({
        message: `Missing conversation page at position ${offset + picks.length}`,
      });
    return {
      count: size,
      offset,
      messages: yield* messages(id, picks, queries.columns),
    };
  }, indexed);
  return {
    conversation: (id, range) => readPage(id, range, EXPORT),
    readMessages: (id, query) =>
      Effect.map(readPage(id, query, DISPLAY), ({ count, messages }) => ({
        total: count,
        messages: messages.map((node) =>
          messageExcerpt(node, query.characters),
        ),
      })),
    conversationPreview: Effect.fnUntraced(function* (id) {
      const reply = excerpts(yield* exec(EXCERPT, [id, ASSISTANT, 1]));
      const picks = reply.length
        ? reply
        : excerpts(
            yield* exec(EXCERPT, [id, USER, PREVIEW_MESSAGE_LIMIT]),
          ).toReversed();
      if (!picks.length) return null;
      const nodes = yield* messages(id, picks, ANSWER_COLUMNS);
      return {
        messageCount: picks[0].size,
        messages: picks.map(({ position }, i) => ({
          index: position,
          ...messageExcerpt(nodes[i], PREVIEW_TEXT_LIMIT),
        })),
      };
    }, indexed),
    latestReply: Effect.fnUntraced(function* (id) {
      const picks = selected(
        yield* exec(`SELECT ${EXPORT.fields} ${TAIL}`, [id, ASSISTANT, 1]),
      );
      const [node] = yield* messages(id, picks, ANSWER_COLUMNS);
      return node?.kind === 'assistant-text' ? node.text.trim() : null;
    }, indexed),
  };
}
