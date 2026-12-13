/**
 * A run's transcript working state: what each written id left behind, the
 * row and stage positions, the open cards and streams, and the live text.
 * Its owner keeps it beside the `TranscriptView` it builds, never on it (the
 * session view's updater keeps one per run, a cold read its own), so a host
 * can neither depend on nor mutate it. `transcriptUpdate.ts` writes it one
 * event at a time; `paint` turns a written slot into the row every host
 * renders.
 */
import {
  TOOL_CALL_STATUS,
  type LogLevel,
  type Stage,
  type ToolCallLog,
} from '@shared/schemas';
import type { CompactionActivityProjection } from '@shared/runs/compactionActivityProjection';
import type { RunLabels } from '@shared/tools/executionsDisplay';
import type { ToolRowModelContext } from '@shared/transcript/toolRowModel';
import {
  compactionActivityRow,
  isFinishedTool,
  type StreamingTextRow,
  type TranscriptRow,
  type TranscriptRowBase,
} from '@shared/transcript/transcriptRow';
import {
  logPayloadRow,
  streamingTextRow,
  toolRow,
  type LogRowPayload,
  type ToolCallFacts,
} from '@shared/transcript/projectTranscriptRow';

import { ownCopy } from './runRows';
import type { TranscriptView } from './sessionView';

// ---------------------------------------------------------------------------
// Working state (never on the view)
// ---------------------------------------------------------------------------

/** The current state of one row id (a text stream, a tool card or a log
 *  row): what a later event for the same id updates, and what `paint` turns
 *  into the row. A stream is open while `running`, a card while its `log`
 *  status is in progress. */
export type RowState =
  | {
      readonly kind: 'text';
      base: TranscriptRowBase;
      readonly rowKind: StreamingTextRow['kind'];
      /** The durable text; live text is held apart (`live`). */
      text: string;
      running: boolean;
      /** The limit that ended an answer early (`response.finalized`). */
      cut?: StreamingTextRow['cut'];
    }
  | {
      readonly kind: 'tool';
      base: TranscriptRowBase;
      log: ToolCallLog;
      /** What the row says of the call beyond its payload. */
      call: ToolCallFacts;
    }
  | {
      readonly kind: 'log';
      readonly base: TranscriptRowBase;
      readonly text: string;
      readonly payload: LogRowPayload;
      /** A user message's fork point (`UserRow.forkAt`). */
      readonly forkAt?: number;
    };

export interface TranscriptIndexes {
  /** Row position by row id. */
  readonly rowIndex: Map<string, number>;
  /** Last position by kind for activity and headlines. Absent until the
   *  first such row, -1 if a replacement left none of that kind. */
  readonly last: Partial<Record<TranscriptRow['kind'], number>>;
  /** Completed or failed tool rows, including calls cut short by the run. */
  toolCalls: number;
  /** Stage position by stage id. */
  readonly stageIndex: Map<string, number>;
  /** The compaction projection's working state. */
  readonly compactionState: CompactionActivityProjection;
  readonly slots: Map<string, RowState>;
  /** The slots that still take live text, indexed by `write`. */
  readonly active: Map<string, Exclude<RowState, { kind: 'log' }>>;
  /** Slots opened so far and slots finished so far: the last `seqNo` (first
   *  appearance) and `finalSeqNo` (became printable) handed out. */
  appended: number;
  finalized: number;
  /** This turn's model-response stream, which `response.finalized` closes. */
  pendingModelResponseId: string | undefined;
  /** The run is waiting or ended: cards and streams stay closed until it
   *  runs again. */
  closed: boolean;
  /** Live text per row id, beside the rows rather than inside them: a chunk
   *  can arrive before its row. A row paints its durable text joined with
   *  this entry; the entry goes when the row finalizes or the run ends, and
   *  with the whole state when the run is removed or unsubscribed. */
  readonly live: Map<string, string>;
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
    compactionState: {
      blocks: [],
      indexByOperationId: new Map(),
      maxAppliedSeqNo: 0,
    },
    slots: new Map(),
    active: new Map(),
    appended: 0,
    finalized: 0,
    pendingModelResponseId: undefined,
    closed: false,
    live: new Map(),
    lastWait: null,
  };
}

/** A transcript with no rows. */
export function emptyTranscript(): TranscriptView {
  return { rows: [], stages: [], finalRows: 0 };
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
  /** The surface shows debug-level log rows. */
  readonly debug: boolean;
  /** The session's runs by id, for the `executions` tool header and a
   *  message's sender; a cold read has none. */
  readonly runLabels?: RunLabels;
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

/** The one writer of `rows`: in place by id, else inserted in `seqNo` order. */
export function upsertRow(
  work: TranscriptWork,
  transcript: TranscriptDraft,
  row: TranscriptRow,
): void {
  const rows = writableArray(work, transcript, 'rows');
  const { ix } = work;
  const { rowIndex, last } = ix;
  // A retry can reopen a finished card. Count what the replacement adds
  // and subtract what it replaced, even on a repeated close.
  if (isFinishedTool(row)) ix.toolCalls += 1;
  const at = rowIndex.get(row.id);
  if (at !== undefined) {
    const previous = rows[at];
    if (isFinishedTool(previous)) ix.toolCalls -= 1;
    rows[at] = row;
    if (previous.kind !== row.kind) {
      last[previous.kind] = rows.findLastIndex(
        (other) => other.kind === previous.kind,
      );
      last[row.kind] = Math.max(last[row.kind] ?? -1, at);
    }
    return;
  }
  // Rows order by their slot's first appearance, a tie (a compaction row
  // and the row that opened it) by time.
  const after = (candidate: TranscriptRow) =>
    (candidate.seqNo - row.seqNo || candidate.timestamp - row.timestamp) > 0;
  let position = rows.length;
  while (position > 0 && after(rows[position - 1])) position -= 1;
  rows.splice(position, 0, row);
  for (let i = position; i < rows.length; i += 1) {
    rowIndex.set(rows[i].id, i);
    last[rows[i].kind] = i;
  }
}

export function upsertCompactionRows(
  work: TranscriptWork,
  transcript: TranscriptDraft,
  changedIndices: readonly number[],
): void {
  for (const blockIndex of changedIndices) {
    const block = work.ix.compactionState.blocks[blockIndex];
    if (block) upsertRow(work, transcript, compactionActivityRow(block));
  }
}

// ---------------------------------------------------------------------------
// One event
// ---------------------------------------------------------------------------

/** One event's working copy: the next value and the slots it wrote. */
export interface TranscriptUpdate extends TranscriptWork {
  readonly next: TranscriptDraft;
  readonly at: number;
  /** The event's durable coordinates: the id of a row it appends. */
  readonly stampId: string;
  readonly written: RowState[];
  touched: boolean;
}

/** A new slot's envelope: the next first-appearance position, and the next
 *  result position when it is printable on arrival. */
export function open(
  d: TranscriptUpdate,
  id: string,
  final: boolean,
  level: LogLevel = 'info',
): TranscriptRowBase {
  d.ix.appended += 1;
  return {
    id,
    seqNo: d.ix.appended,
    timestamp: d.at,
    level,
    verbose: d.debug,
    ...(final ? { finalSeqNo: (d.ix.finalized += 1) } : {}),
  };
}

/** The envelope once the row became printable; finishes once. */
export function markFinal(ix: TranscriptIndexes, base: TranscriptRowBase) {
  return base.finalSeqNo === undefined
    ? { ...base, finalSeqNo: (ix.finalized += 1) }
    : base;
}

export function write(d: TranscriptUpdate, slot: RowState): void {
  const { id } = slot.base;
  d.ix.slots.set(id, slot);
  if (
    (slot.kind === 'text' && slot.running) ||
    (slot.kind === 'tool' && slot.log.status === TOOL_CALL_STATUS.IN_PROGRESS)
  ) {
    d.ix.active.set(id, slot);
  } else d.ix.active.delete(id);
  d.written.push(slot);
  d.touched = true;
}

/** The row a slot paints, over the live text held for it: a stream's text
 *  in place of its durable one, a card's output so far. No row while a
 *  text is blank. */
export function slotRow(
  slot: RowState,
  live: string | undefined,
  run: ToolRowModelContext,
): TranscriptRow | undefined {
  switch (slot.kind) {
    case 'text': {
      return streamingTextRow(
        slot.base,
        slot.rowKind,
        live ?? slot.text,
        slot.running,
        slot.cut,
      );
    }
    case 'tool':
      return toolRow(slot.base, slot.log, live, run, slot.call);
    case 'log':
      return logPayloadRow(
        slot.base,
        slot.text,
        slot.payload,
        slot.forkAt,
        run.runLabels,
      );
  }
}

/**
 * Paint one written slot. A row that takes live text joins its durable
 * fields with that text, which may have arrived first; a finalizing row
 * drops it.
 */
export function paint(d: TranscriptUpdate, slot: RowState): void {
  const { ix, next } = d;
  const id = slot.base.id;
  const takesLive = ix.active.has(id);
  // One holder of a row's live text, `live`, whichever arrives first: chunks
  // extend it, and a stream applied before any chunk seeds it with the text
  // it carried, so the chunk re-delivering that text from offset zero ends
  // within the length held and is dropped.
  if (takesLive && slot.kind === 'text' && slot.text && !ix.live.has(id)) {
    ix.live.set(id, slot.text);
  }
  const row = slotRow(slot, takesLive ? ix.live.get(id) : undefined, d);
  if (row) upsertRow(d, next, row);
  if (!takesLive) ix.live.delete(id);
}
