/**
 * The conversation is numbered in transcript order. Store the position of
 * each visible message and where to read it, never another copy of its text.
 * A tool occupies a stable position even if another tool finishes first,
 * a wait cuts it or a resume reopens it.
 */
import { Array as Arr, Effect, Schema, absurd } from 'effect';

import {
  toJsonValue,
  MESSAGE_TYPES,
  ROW_KINDS,
  type ExportNode,
  type RunId,
  RunIdSchema,
  type SessionRow,
  type ToolCallStatus,
  TOOL_CALL_STATUS,
  type ToolCallLog,
} from '@shared/schemas';
import type { RunReads } from '@shared/session/database';
import { closesRunWindow } from '@shared/session/runRowReads';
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
  previewMessage,
  stringifyConversationValue,
} from '@shared/transcript/conversationFormat';
import { CUT_BY_RUN_END_NOTE } from '@shared/transcript/transcriptRow';
import { formatToolResultAsText } from '@tools/core/toolResultText';

import { EVENT_COLUMNS, EVENT_JOINS } from './rowCodec';
import {
  CARD_HISTORY_TYPES,
  PAGE_ROWS,
  displayParts,
  type RowReader,
} from './rowReader';
import { StoreCheckFailed } from './storeAside';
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
type PreviewRole = typeof USER | typeof ASSISTANT;

/** Decide membership and preview visibility from the transcript row.
 * Build the export value only for a selected message. */
function message(
  slot: Exclude<RowState, { kind: 'tool' }>,
  state: TranscriptWork,
):
  | { readonly role?: PreviewRole; readonly read: () => ExportNode }
  | undefined {
  const row = slotRow(slot, state);
  switch (row?.kind) {
    case 'user':
      if (!row.text.full) return;
      return {
        role:
          row.attachments.length || /\S/.test(row.text.full) ? USER : undefined,
        read: () => ({
          kind: 'user-message',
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
      return { read: () => ({ kind: 'thinking', text: row.text.full }) };
    case 'webSearch': {
      const { query } = row;
      return query
        ? { read: () => ({ kind: 'web-search', query }) }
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
// third is a marker for the run boundary. Only entries with a source
// participate in the numbering. A role makes one eligible for preview.
const MESSAGE = 0;
const RESULT = 1;
const STANDING = 2;
interface Location {
  readonly commit: number;
  readonly ordinal: number;
  readonly slot?: string;
  readonly part: typeof MESSAGE | typeof RESULT | typeof STANDING;
  readonly source?: number;
  readonly role?: PreviewRole;
  readonly status?: ToolCallStatus | 'cut' | 'closed' | 'running';
  readonly name?: string;
}
const priorSlots = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Union([
      Schema.Struct({
        id: RunIdSchema,
        status: Schema.Literals(['closed', 'running']),
      }),
      Schema.Struct({
        id: RunIdSchema,
        slot: Schema.String,
        source: Schema.Int,
        at: Schema.Int,
        status: Schema.Literals([
          ...Object.values(TOOL_CALL_STATUS),
          'cut',
        ] as const),
        name: Schema.String,
      }),
    ]),
  ),
);
const previous = (
  index: string,
) => `SELECT s.logical_id AS id, c.slot, c.status, c.name, c.source, e.at
  FROM json_each(?) j
  CROSS JOIN event_sequence s ON s.kind='run' AND s.logical_id=j.value ->> 0
  CROSS JOIN conversation_part c INDEXED BY ${index} ON c.aggregate=s.id
  CROSS JOIN event e ON e."commit"=c.first`;
const SAVE = `INSERT INTO conversation_part (aggregate, first, ordinal, slot, part, source, role, status, name)
  SELECT e.aggregate, e."commit", j.value ->> 'ordinal', j.value ->> 'slot',
    j.value ->> 'part', j.value ->> 'source', j.value ->> 'role', j.value ->> 'status', j.value ->> 'name'
  FROM json_each(?) j CROSS JOIN event e ON e."commit" = j.value ->> 'commit'
  ON CONFLICT(aggregate, slot, part) WHERE slot IS NOT NULL DO UPDATE SET
    source = excluded.source, role = excluded.role, status = excluded.status, name = excluded.name
  WHERE excluded.part <> ${MESSAGE} OR excluded.source IS NOT NULL`;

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
  const touched: [RunId, string, number][] = [];
  const closing: [RunId][] = [];
  for (const [id, events] of runs) {
    if (events.every((e) => e.type === 'log' || e.type === 'response'))
      continue;
    touched.push([id, '', STANDING]);
    const cards = new Set<string>();
    for (const e of events)
      if (e.type === 'tool.start' || e.type === 'tool.end') cards.add(e.logId);
    for (const key of cards) touched.push([id, key, MESSAGE]);
    if (events.some(closesRunWindow)) closing.push([id]);
  }
  const held = touched.length
    ? yield* exec(
        `${previous('conversation_slots')} WHERE c.slot=j.value ->> 1 AND c.part=j.value ->> 2 AND c.status IS NOT NULL
     UNION ALL ${previous('conversation_open')} WHERE c.status='in_progress'`,
        [JSON.stringify(touched), JSON.stringify(closing)],
      )
    : [];
  const prior = Map.groupBy(priorSlots(held), (entry) => entry.id);
  const updates: Location[] = [];
  for (const [id, events] of runs) {
    const state = coldTranscriptWork();
    const { ix } = state;
    for (const priorSlot of prior.get(id) ?? []) {
      if (!('slot' in priorSlot)) ix.closed = priorSlot.status === 'closed';
      else {
        const { slot, status, source, name, at } = priorSlot;
        rememberSlot(ix, {
          kind: 'tool',
          inputCommit: source,
          base: open({ ix, at }, slot, status !== TOOL_CALL_STATUS.IN_PROGRESS),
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
        if (!node && event.type !== 'response') continue;
        updates.push({
          commit,
          ordinal,
          part: MESSAGE,
          slot: event.type === 'response' ? key : undefined,
          source: node ? commit : undefined,
          role: node?.role,
        });
      }
    }
    if (closed !== ix.closed)
      updates.push({
        commit: events[0].commit,
        ordinal: 0,
        slot: '',
        part: STANDING,
        status: ix.closed ? 'closed' : 'running',
      });
    for (const { first, last, slot } of cards.values()) {
      const cut = slot.call.cutByRunEnd;
      const result = cut || resultOf(slot.log.result, slot.log) !== undefined;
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
          name: slot.log.toolName,
          status: cut ? 'cut' : slot.log.status,
        },
        {
          ...at,
          part: RESULT,
          source: result ? last : undefined,
          role: result ? USER : undefined,
          status: cut ? 'cut' : undefined,
        },
      );
    }
  }
  if (updates.length) yield* exec(SAVE, [JSON.stringify(updates)]);
});

const decodeCount = Schema.decodeUnknownSync(Schema.Int);
const selected = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      slot: Schema.NullOr(Schema.String),
      first: Schema.Int,
      ordinal: Schema.Int,
      part: Schema.Int,
      source: Schema.NullOr(Schema.Int),
      name: Schema.NullOr(Schema.String),
    }),
  ),
);
const OWNER = `WHERE aggregate=(SELECT id FROM event_sequence WHERE kind='run'
    AND logical_id=? AND closed_by IS NULL) AND source IS NOT NULL`;
const SELECT_PARTS = `SELECT first,ordinal,part,name,iif(part=${RESULT},NULL,slot) AS slot,
  iif(part=${RESULT} AND status='cut',NULL,source) AS source FROM conversation_part`;
const PAGE = `${SELECT_PARTS} ${OWNER} ORDER BY first, ordinal, part LIMIT ? OFFSET ?`;
const TAIL = `${SELECT_PARTS} INDEXED BY conversation_replies ${OWNER} AND role=? ORDER BY first DESC, ordinal DESC, part DESC LIMIT ?`;
const TOTAL = `SELECT count(*) AS n FROM conversation_part ${OWNER}`;

/** One snapshot for an index selection, its count and the original rows
 * selected by it. A body shared by two calls is decoded only once. */
export function conversationReads(
  { exec, snapshot }: Pick<StoreConnection, 'exec' | 'snapshot'>,
  read: RowReader['read'],
): Pick<RunReads, 'conversation' | 'conversationPreview' | 'latestReply'> {
  const count = Effect.fnUntraced(function* (id: RunId) {
    const [row] = yield* exec(TOTAL, [id]);
    return decodeCount(row.n);
  });
  const messages = Effect.fnUntraced(function* (
    id: RunId,
    picks: ReturnType<typeof selected>,
  ) {
    if (!picks.length) return [];
    // A response opens several independent slots. A log and a result
    // are the sole message of their kind at their source commit.
    type Entry = ReturnType<typeof selected>[number];
    const wanted = new Map<string | number, Entry>();
    const commits = new Set<number>();
    for (const pick of picks) {
      if (pick.source === null) continue;
      wanted.set(pick.slot ?? pick.source, pick);
      commits.add(pick.source);
    }
    const values = new Map<string | number, ExportNode>();
    // A full export may name thousands of compressed source events. Bound
    // the raw rows and inflated strings held alongside its output.
    for (const batch of Arr.chunksOf([...commits], PAGE_ROWS)) {
      const rows = yield* exec(
        `SELECT ${EVENT_COLUMNS} FROM json_each(?) j
        CROSS JOIN event e ON e."commit" = j.value ${EVENT_JOINS}
        WHERE s.kind='run' AND s.logical_id=? AND s.closed_by IS NULL`,
        [JSON.stringify(batch), id],
      );
      const state = coldTranscriptWork();
      for (const event of yield* read(rows)) {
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
              values.set(row.logId, {
                kind: 'tool-call',
                name: call.name,
                input: input ?? {},
              });
            }
            if (row.type === 'tool.end' && wanted.has(commit)) {
              const result = resultOf(row.result, row.log);
              if (result) values.set(commit, result());
            }
            continue;
          }
          const { written } = recordTranscriptEvent(
            emptyTranscript(),
            state,
            row,
          );
          for (const slot of written) {
            if (slot.kind === 'tool') continue;
            const id = row.type === 'log' ? commit : slot.base.id;
            if (wanted.get(id)?.source !== commit) continue;
            const value = message(slot, state);
            if (value) values.set(id, value.read());
          }
        }
      }
    }
    const nodes: ExportNode[] = [];
    for (const pick of picks) {
      const id = pick.slot ?? pick.source;
      if (id === null)
        nodes.push({ kind: 'tool-result', text: CUT_BY_RUN_END_NOTE });
      else {
        const node = values.get(id);
        if (!node)
          return yield* new StoreCheckFailed({
            message: `Missing conversation source at commit ${pick.source}`,
          });
        nodes.push(node);
      }
    }
    return nodes;
  });
  const latest = (id: RunId) =>
    exec(TAIL, [id, ASSISTANT, 1]).pipe(Effect.map(selected));
  return {
    conversation: Effect.fnUntraced(function* (id, range) {
      const { offset, limit } =
        range === 'all' ? { offset: 0, limit: -1 } : range;
      const picks = selected(yield* exec(PAGE, [id, limit, offset]));
      const size = range === 'all' ? picks.length : yield* count(id);
      return {
        count: size,
        offset: Math.min(offset, size),
        messages: yield* messages(id, picks),
      };
    }, snapshot),
    conversationPreview: Effect.fnUntraced(function* (id) {
      const reply = yield* latest(id);
      const picks = reply.length
        ? reply
        : selected(
            yield* exec(TAIL, [id, USER, PREVIEW_MESSAGE_LIMIT]),
          ).toReversed();
      if (!picks.length) return null;
      const nodes = yield* messages(id, picks);
      const size = yield* count(id);
      const excerpt = [];
      for (const [i, pick] of picks.entries()) {
        const [row] = yield* exec(
          TOTAL + ' AND (first, ordinal, part) > (?, ?, ?)',
          [id, pick.first, pick.ordinal, pick.part],
        );
        excerpt.push(previewMessage(size - decodeCount(row.n), nodes[i]));
      }
      return { messageCount: size, messages: excerpt };
    }, snapshot),
    latestReply: Effect.fnUntraced(function* (id) {
      const [node] = yield* messages(id, yield* latest(id));
      return node?.kind === 'assistant-text' ? node.text.trim() : null;
    }, snapshot),
  };
}
