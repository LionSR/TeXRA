/**
 * A run's transcript working state: what each written id left behind, the
 * row and stage positions, the open cards and streams, and the live text.
 * Its owner keeps it beside the `TranscriptView` it builds, never on it (the
 * session view's updater keeps one per run, a cold read its own), so a host
 * can neither depend on nor mutate it. `transcriptUpdate.ts` writes it one
 * event at a time; `paint` turns a written slot into the row every host
 * renders.
 */
import { Array as Arr, HashMap, Option } from 'effect';

import { TOOL_CALL_STATUS, type LogLevel, type Stage } from '@shared/schemas';
import type { RunLookup } from '@shared/tools/executionsDisplay';
import {
  toolRow,
  type ToolSlot,
  type LiveOutput,
} from '@shared/transcript/toolRowModel';
import type { TranscriptText } from '@shared/transcript/transcriptText';
import {
  compactionActivityRow,
  isFinishedTool,
  type StreamingTextRow,
  type CompactionActivityBlock,
  type TranscriptRow,
  type TranscriptRowBase,
} from '@shared/transcript/transcriptRow';
import {
  logPayloadRow,
  shownText,
  type LogRowPayload,
} from '@shared/transcript/projectTranscriptRow';

import { ownCopy } from './runRows';
import type { TranscriptView } from './sessionView';

// ---------------------------------------------------------------------------
// Working state (never on the view)
// ---------------------------------------------------------------------------

export type TranscriptSlot =
  | {
      readonly kind: 'text';
      base: TranscriptRowBase;
      readonly rowKind: StreamingTextRow['kind'];
      /** The final text. While open, only the live stream holds its text. */
      text: string | undefined;
      /** The limit that ended an answer early, from its response. */
      cut?: StreamingTextRow['cut'];
    }
  | (ToolSlot & {
      readonly kind: 'tool';
      /** The row that last supplied the input, even if a later update
       *  supplied the name or result. */
      inputCommit: number;
    });

/** A card or response can be updated by id. A log is written once. */
export type RowState =
  | TranscriptSlot
  | {
      readonly kind: 'log';
      readonly base: TranscriptRowBase;
      readonly text: string;
      readonly payload: LogRowPayload;
      /** A user message's fork point (`UserRow.forkAt`). */
      readonly forkAt?: number;
    };

/** Chunk offsets count every character, including leading lines that
 *  a model's row omits. A card uses its output as written. */
interface LiveRow extends LiveOutput {
  readonly shown: TranscriptText | undefined;
}

/** A compaction still awaiting its outcome. */
interface OpenCompaction extends Pick<
  CompactionActivityBlock,
  'startPosition' | 'startedAt'
> {
  /** A later user message or tool interrupted it, until its outcome arrives. */
  readonly interrupted: boolean;
}
export interface TranscriptIndexes {
  /** Row position by row id. */
  readonly rowIndex: Map<string, number>;
  /** Last position by kind, and the newest message with a headline.
   *  Absent until the first such row, -1 after the last is removed. */
  readonly last: Partial<Record<TranscriptRow['kind'] | 'message', number>>;
  /** Completed or failed tool rows, including calls cut short by the run. */
  toolCalls: number;
  /** Stage position by stage id. */
  readonly stageIndex: Map<string, number>;
  /** Compactions still awaiting an outcome, by operation id, in increasing
   *  order of position. A wait or end makes an interruption final. */
  readonly compactions: Map<string, OpenCompaction>;
  readonly slots: Map<string, TranscriptSlot>;
  /** The last first-appearance position assigned to a row or stage. */
  appended: number;
  /** Number of rows left by the previous activation. */
  previousRows: number;
  /** The run is waiting or ended: cards and streams stay closed until it
   *  runs again. */
  closed: boolean;
  /** Open cards and streams, by id. A card can open before its first
   *  chunk (undefined), or receive output before its first row. Closing
   *  a slot removes its entry regardless of which arrived first. */
  readonly live: Map<string, LiveRow | undefined>;
  /** The `seq` of the run's newest wait (a `run.position` at `waiting`):
   *  the point a user message that follows forks at. */
  lastWait: number | null;
}

/** A fresh run's working state. */
export function emptyTranscriptIndexes(): TranscriptIndexes {
  return {
    rowIndex: new Map(),
    last: {},
    toolCalls: 0,
    stageIndex: new Map(),
    compactions: new Map(),
    slots: new Map(),
    appended: 0,
    previousRows: 0,
    closed: false,
    live: new Map(),
    lastWait: null,
  };
}

/** A transcript with no rows. */
export function emptyTranscript(): TranscriptView {
  return { rows: [], stages: [], finalRows: 0, suggested: [] };
}

/** A transcript one update call is building: a fresh envelope over the
 *  previous transcript's arrays, written field by field until published. */
export type TranscriptDraft = {
  -readonly [K in keyof TranscriptView]: TranscriptView[K];
};
/** The arrays of a draft this call owns, as it writes them. */
type DraftArrays = {
  readonly rows: TranscriptRow[];
  readonly stages: Stage[];
};

// ---------------------------------------------------------------------------
// Copy on first write
// ---------------------------------------------------------------------------

/**
 * A run's working state, the arrays the current update call created, and
 * what its rows read of the run and the session. The arrays are written in
 * place; any other array belongs to a transcript already returned, so it is
 * copied on its first write, and one call copies each array at most once,
 * however many events it applies.
 */
export interface TranscriptWork {
  readonly ix: TranscriptIndexes;
  readonly owned: WeakSet<object>;
  /** The session's runs by id, for the `executions` tool header and a
   *  message's sender; a cold read has none. */
  readonly lookupRun?: RunLookup;
  /** Nobody drives the run's turn: a card still open paints as
   *  interrupted. A cold read, which knows no holder, says false. */
  readonly interrupted: boolean;
}

/** `transcript[key]`, writable: copied into `transcript` unless this call
 *  created it. */
export function writableArray<K extends keyof DraftArrays>(
  work: TranscriptWork,
  transcript: TranscriptDraft,
  key: K,
): DraftArrays[K] {
  const current: TranscriptDraft[keyof DraftArrays] = transcript[key];
  // An array in `owned` is the copy this function made for the current call,
  // so writing it reaches no published transcript.
  const copy = ownCopy(
    work.owned,
    current,
    // cast: a spread of `transcript[key]` is that key's array, writable.
    (held) => [...held] as DraftArrays[K],
  );
  if (copy !== current) Object.assign(transcript, { [key]: copy });
  return copy;
}

// A message with only attachments is still a user row, but has no headline.
// A live answer must not displace the last finished one.
const hasMessageText = (row: TranscriptRow) =>
  (row.kind === 'assistant' && !row.streaming) ||
  (row.kind === 'user' && /\S/.test(row.text.full));

// Each updater owns its sequence of arrays. Extending an array or
// replacing its last row leaves every earlier position intact, even
// across skipped frames. An insertion, deletion or older edit breaks
// that guarantee. The symbol holds no earlier arrays alive.
const sequences = new WeakMap<readonly TranscriptRow[], symbol>();

function continueRows(
  before: readonly TranscriptRow[],
  after: TranscriptRow[],
): void {
  if (before !== after) {
    const sequence = sequences.get(before) ?? Symbol();
    sequences.set(before, sequence);
    sequences.set(after, sequence);
  }
}

// Keep the first snapshot and one replacement per open row. Skipping
// frames never requires keeping an intermediate snapshot alive.
interface Continuation {
  readonly base: TranscriptView;
  readonly prefix: number;
  readonly updates: HashMap.HashMap<
    string,
    { readonly index: number; readonly row: TranscriptRow }
  >;
}

const continuations = new WeakMap<TranscriptView, Continuation>();

/** The base fixes row positions, stages, call summaries and the printable
 * prefix. Pass a row from base.rows to current for its latest text in this
 * snapshot. Reading view.rows applies all replacements once instead. */
export function transcriptTail(view: TranscriptView): {
  readonly base: TranscriptView;
  readonly current: (row: TranscriptRow) => TranscriptRow;
} {
  const changes = continuations.get(view);
  if (!changes) return { base: view, current: (row) => row };
  const { base, updates } = changes;
  return {
    base,
    current(original) {
      const update = Option.getOrUndefined(HashMap.get(updates, original.id));
      return update && base.rows[update.index] === original
        ? update.row
        : original;
    },
  };
}

/** A text-only change preserves the layout of every row in the base. */
export function continueText(
  view: TranscriptView,
  index: number,
  row: TranscriptRow,
): TranscriptView {
  const prior = continuations.get(view);
  const base = prior?.base ?? view;
  const updates = HashMap.set(prior?.updates ?? HashMap.empty(), row.id, {
    index,
    row,
  });
  const prefix = Math.min(prior?.prefix ?? index, index);
  let rows: TranscriptView['rows'] | undefined;
  const content: TranscriptView = {
    get rows() {
      if (rows) return rows;
      const copy = base.rows.slice();
      for (const [, update] of updates) copy[update.index] = update.row;
      if (prefix === copy.length - 1) continueRows(base.rows, copy);
      return (rows = copy);
    },
    stages: base.stages,
    finalRows: base.finalRows,
    suggested: base.suggested,
  };
  continuations.set(content, { base, prefix, updates });
  return content;
}

/** Number of leading rows known to be unchanged, or undefined if
 * stages differ. A reader can resume there even if it missed frames.
 * A new source or an edit farther back can give zero. */
export function transcriptPrefix(
  before: TranscriptView,
  after: TranscriptView,
): number | undefined {
  if (before.stages !== after.stages) return undefined;
  const left = continuations.get(before);
  const previous = (left?.base ?? before).rows;
  const length = previous.length;
  if (before === after || length === 0) return length;
  const right = continuations.get(after);
  const next = (right?.base ?? after).rows;
  const prefix = Math.min(left?.prefix ?? length, right?.prefix ?? length);
  if (previous === next) return prefix;
  const sequence = sequences.get(previous);
  if (!sequence || sequence !== sequences.get(next) || length > next.length)
    return 0;
  return previous[length - 1] === next[length - 1]
    ? prefix
    : Math.min(prefix, length - 1);
}

/** Write a visible row in place by id, else insert it in sequence order. */
export function upsertRow(
  work: TranscriptWork,
  transcript: TranscriptDraft,
  row: TranscriptRow,
): void {
  const previousRows = transcript.rows;
  const rows = writableArray(work, transcript, 'rows');
  const { ix } = work;
  const { rowIndex, last } = ix;
  // A retry can reopen a finished card. Count what the replacement adds
  // and subtract what it replaced, even on a repeated close.
  const finished = isFinishedTool(row);
  if (finished) ix.toolCalls += 1;
  const at = rowIndex.get(row.id);
  if (at !== undefined) {
    const previous = Arr.getUnsafe(rows, at);
    if (isFinishedTool(previous)) {
      ix.toolCalls -= 1;
      if (!finished && at < transcript.finalRows) transcript.finalRows = at;
    }
    if (at === rows.length - 1) continueRows(previousRows, rows);
    else sequences.delete(rows);
    rows[at] = row;
    if (previous.kind !== row.kind) {
      forgetRow(last, transcript, at, previous.kind);
      last[row.kind] = Math.max(last[row.kind] ?? -1, at);
    }
    if (hasMessageText(row)) last.message = Math.max(last.message ?? -1, at);
    return;
  }
  // Rows order by their slot's first appearance, a tie (a compaction row
  // and the row that opened it) by time.
  const after = (candidate: TranscriptRow) =>
    (candidate.seqNo - row.seqNo || candidate.timestamp - row.timestamp) > 0;
  const position = rows.findLastIndex((candidate) => !after(candidate)) + 1;
  if (position === rows.length) continueRows(previousRows, rows);
  else sequences.delete(rows);
  rows.splice(position, 0, row);
  indexRows(ix, transcript, position);
}

export function finishCompactions(
  work: TranscriptWork,
  transcript: TranscriptDraft,
): void {
  const { compactions } = work.ix;
  for (const [operationId, { startPosition, startedAt }] of compactions) {
    upsertRow(
      work,
      transcript,
      compactionActivityRow({
        operationId,
        startPosition,
        startedAt,
        status: 'interrupted',
        final: true,
      }),
    );
  }
  compactions.clear();
}

// ---------------------------------------------------------------------------
// One event
// ---------------------------------------------------------------------------

/** One event's working copy: the next value and the slots it wrote. */
export interface TranscriptUpdate extends TranscriptWork {
  readonly next: TranscriptDraft;
  readonly at: number;
  readonly written: RowState[];
  /** A change beyond the individual rows, such as a stage ending. */
  touched: boolean;
}

/** A row's first position stays fixed when its content changes. */
export function open(
  d: Pick<TranscriptUpdate, 'ix' | 'at'>,
  id: string,
  level: LogLevel = 'info',
): TranscriptRowBase {
  d.ix.appended += 1;
  return {
    id,
    seqNo: d.ix.appended,
    timestamp: d.at,
    level,
  };
}

/** Whether `slot` still takes live text: a stream not yet final, or a card
 *  whose call is in progress. */
export function takesLiveText(
  slot: TranscriptSlot | undefined,
): slot is TranscriptSlot {
  return (
    (slot?.kind === 'text' && slot.text === undefined) ||
    (slot?.kind === 'tool' && slot.log.status === TOOL_CALL_STATUS.IN_PROGRESS)
  );
}

/** Remember a new or restored slot and the text it can still receive. */
export function rememberSlot(
  ix: TranscriptIndexes,
  slot: TranscriptSlot,
): void {
  const { id } = slot.base;
  ix.slots.set(id, slot);
  if (takesLiveText(slot)) {
    if (!ix.live.has(id)) ix.live.set(id, undefined);
  } else ix.live.delete(id);
}

/** Open calls and live responses. Output can arrive before its card. */
export function openSlots(ix: TranscriptIndexes) {
  return Array.from(ix.live.keys(), (id) => ix.slots.get(id)).filter(
    takesLiveText,
  );
}

/** The row a slot paints, over the live text held for it: a stream's text
 *  in place of its durable one, a card's output so far. No row while a
 *  text is blank. */
export function slotRow(
  slot: RowState,
  work: TranscriptWork,
): TranscriptRow | undefined {
  switch (slot.kind) {
    case 'text': {
      const live = work.ix.live.get(slot.base.id);
      const text = live ? live.shown : shownText(slot.text ?? '');
      if (!text) return undefined;
      return {
        ...slot.base,
        kind: slot.rowKind,
        text,
        streaming: slot.text === undefined,
        ...(slot.cut === undefined ? {} : { cut: slot.cut }),
      };
    }
    case 'tool':
      return toolRow(slot, work, work.ix.live.get(slot.base.id));
    case 'log':
      return logPayloadRow(
        slot.base,
        slot.text,
        slot.payload,
        slot.forkAt,
        work.lookupRun,
      );
  }
}

/**
 * A replacement can consist entirely of whitespace. Keep the stream's
 * position for any later text, but remove the previously visible row.
 */
export function hideStream(
  work: TranscriptWork,
  transcript: TranscriptDraft,
  id: string,
) {
  const { rowIndex, last } = work.ix;
  const index = rowIndex.get(id);
  if (index === undefined) return;
  const old = transcript.rows[index];
  if ((old?.kind !== 'assistant' && old?.kind !== 'thinking') || !old.streaming)
    return;
  const rows = writableArray(work, transcript, 'rows');
  sequences.delete(rows);
  rows.splice(index, 1);
  if (index < transcript.finalRows) transcript.finalRows--;
  rowIndex.delete(id);
  forgetRow(last, transcript, index, old.kind);
  indexRows(work.ix, transcript, index);
}

function forgetRow(
  last: TranscriptIndexes['last'],
  { rows }: TranscriptView,
  index: number,
  kind: TranscriptRow['kind'],
) {
  if (last[kind] === index)
    last[kind] = rows.findLastIndex((row) => row.kind === kind);
  if (last.message === index) last.message = rows.findLastIndex(hasMessageText);
}

/** Restore positions after inserting or removing a row. */
function indexRows(
  { rowIndex, last }: TranscriptIndexes,
  { rows }: TranscriptView,
  index: number,
) {
  for (const [offset, row] of rows.slice(index).entries()) {
    const at = index + offset;
    rowIndex.set(row.id, at);
    last[row.kind] = at;
    if (hasMessageText(row)) last.message = at;
  }
}
