/**
 * Reads and live inputs over a run's transcript working state: live text
 * chunks, repainting open cards, and finishing open compactions.
 */
import { HashMap } from 'effect';

import type { TextChunk } from '@shared/schemas';
import { toolCallTexts } from '@shared/toolUse';
import {
  isFinalRow,
  rowHeadline,
  type TranscriptRow,
} from '@shared/transcript/transcriptRow';
import { shownText } from '@shared/transcript/projectTranscriptRow';
import {
  transcriptText,
  type TranscriptText,
} from '@shared/transcript/transcriptText';

import { STREAMING_TEXT_ROW_KIND } from './transcriptLogRows';
import {
  continueRows,
  hideStream,
  openSlots,
  rememberSlot,
  open,
  slotRow,
  takesLiveText,
  finishCompactions,
  upsertRow,
  type TranscriptDraft,
  type TranscriptIndexes,
  type TranscriptWork,
} from './transcriptState';
import type { RunView, TranscriptView } from './sessionView';

// ---------------------------------------------------------------------------
// Run facts read from the transcript (here, never by a host)
// ---------------------------------------------------------------------------

function nonEmpty(text: string | undefined): string | undefined {
  return text !== undefined && text.trim().length > 0 ? text : undefined;
}

/** The newest user instruction or finished reply, falling back to the
 * newest operational summary. While nobody is driving the turn, its
 * partial answer can describe it without becoming permanent. */
function latestLine(
  { rows }: TranscriptView,
  last: TranscriptIndexes['last'],
  interrupted: boolean,
): string | null {
  const message = Math.max(
    last.message ?? -1,
    interrupted ? (last.assistant ?? -1) : -1,
  );
  if (message >= 0) return rowHeadline(rows[message]);
  const operational = Math.max(
    last.tool ?? -1,
    last.log ?? -1,
    last.error ?? -1,
  );
  for (let i = operational; i >= 0; i -= 1) {
    const row = rows[i];
    if (row.kind === 'tool') {
      const line =
        nonEmpty(toolCallTexts(row.log).headerSummary) ??
        nonEmpty(row.model.headerLabel);
      if (line) return line;
    } else if (row.kind === 'error' || row.kind === 'log') {
      const line = nonEmpty(rowHeadline(row));
      if (line) return line;
    }
  }
  return null;
}

/** One subscription, including the last sequence read for it. It can
 * exist before the run starts or after its removal. */
export interface SelectedTranscript {
  seq: number;
  content: TranscriptView;
  ix?: TranscriptIndexes;
}

/**
 * Read the run summary from the transcript and its indexes.
 * Advance `finalRows`, the contiguous leading prefix of finished rows: an
 * append-only scrollback prints rows in order, so a row is finished for
 * printing only once every row before it is. Only the tail past the previous
 * frontier is walked. A row that can change on resume stays live.
 */
export function publishTranscript(
  selected: SelectedTranscript,
  run: RunView,
  turnOver: boolean,
): RunView {
  const { ix, content } = selected;
  if (!ix) return run;
  // Until a turn ends, further text in an open row changes
  // neither its headline nor its printable prefix.
  const transcript = turnOver
    ? content
    : (continuations.get(content)?.base ?? content);
  const { rows, finalRows } = transcript;
  let index = finalRows;
  let stop: number | undefined;
  while (index < rows.length) {
    const row = rows[index];
    if (!isFinalRow(row, run.identity)) break;
    // A stream beginning with whitespace already has a position. A later
    // row cannot print before it just because its text is still invisible.
    if (ix.live.size) {
      if (stop === undefined) {
        stop = Infinity;
        for (const [id, text] of ix.live) {
          if (!text || text.shown) continue;
          const slot = ix.slots.get(id);
          if (slot?.kind === 'text') stop = Math.min(stop, slot.base.seqNo);
        }
      }
      if (row.seqNo >= stop) break;
    }
    index += 1;
  }
  if (index !== finalRows) selected.content = { ...content, finalRows: index };
  const thinking = rows[ix.last.thinking ?? -1];
  const thinkingActive =
    !turnOver && thinking?.kind === 'thinking' && thinking.streaming;
  const compactingActive = !turnOver && !!ix.compactions?.running.size;
  const line = latestLine(transcript, ix.last, turnOver);
  return run.toolCalls === ix.toolCalls &&
    run.thinkingActive === thinkingActive &&
    run.compactingActive === compactingActive &&
    run.latestLine === line
    ? run
    : {
        ...run,
        toolCalls: ix.toolCalls,
        thinkingActive,
        compactingActive,
        latestLine: line,
      };
}

// Keep the first snapshot and one replacement per open row. Readers can
// skip frames without holding on to any intermediate snapshots.
const continuations = new WeakMap<
  TranscriptView,
  ReturnType<typeof transcriptTail>
>();

/** The base fixes row positions, stages, call summaries and the printable
 * prefix. Only open rows can have new text. A reader of the whole transcript
 * can use view.rows directly, which applies all replacements once. */
export function transcriptTail(view: TranscriptView): {
  readonly base: TranscriptView;
  readonly updates: HashMap.HashMap<
    string,
    {
      readonly index: number;
      readonly row: TranscriptRow;
    }
  >;
} {
  return continuations.get(view) ?? { base: view, updates: HashMap.empty() };
}

/**
 * A chunk extends the text held through `from`, or replaces it from zero.
 * Ignore an earlier delivery or a chunk for an already finished row. The
 * first model chunk opens a row at the run's latest time. A response sets
 * its durable time and text, or `ended` closes it on the text received.
 * A chunk with no visible row produces no update.
 */
export function applyLiveText(
  run: RunView,
  work: TranscriptWork,
  transcript: TranscriptView,
  chunk: TextChunk,
): TranscriptView | undefined {
  const { ix } = work;
  if (ix.closed) return undefined;
  const id = chunk.rowId;
  let slot = ix.slots.get(id);
  if (slot && !takesLiveText(slot)) return undefined;
  const previous = ix.live.get(id);
  const held = previous?.raw ?? '';
  const grows = chunk.to > held.length;
  if (grows && chunk.from > held.length) {
    throw new Error(
      `text chunk for ${chunk.runId}/${id} starts at ${chunk.from}, past the ${held.length} characters held`,
    );
  }
  if (slot === undefined && chunk.kind !== undefined) {
    slot = {
      kind: 'text',
      base: open({ ix, at: run.lastTimestamp }, id),
      rowKind: STREAMING_TEXT_ROW_KIND[chunk.kind],
      text: undefined,
    };
    rememberSlot(ix, slot);
  } else if (!grows && chunk.ended === undefined) return undefined;
  const raw = grows ? held.slice(0, chunk.from) + chunk.text : held;
  if (slot?.kind === 'text' && chunk.ended) {
    slot.text = raw;
    ix.live.delete(id);
  } else {
    // Once the first visible character arrived, an append cannot change
    // which leading lines the row hides. A replacement can.
    if (slot?.kind === 'text') {
      let shown: TranscriptText | undefined;
      const before = previous?.shown?.full;
      if (before && grows && chunk.from === held.length) {
        const full = before.length === held.length ? raw : before + chunk.text;
        shown = transcriptText(full);
      } else shown = shownText(raw);
      ix.live.set(id, { raw, shown });
    } else {
      let distinct =
        chunk.from === held.length ? previous?.distinct : undefined;
      if (distinct === 'blank' && /\S/.test(chunk.text)) distinct = undefined;
      ix.live.set(id, { raw, shown: undefined, distinct });
    }
  }
  // Output can precede its card. A blank stream has no row yet.
  if (!slot) return undefined;
  const row = slotRow(slot, work);
  if (!row) {
    if (!ix.rowIndex.has(id) && !chunk.ended) return undefined;
    const next = { ...transcript };
    hideStream(work, next, id);
    return next;
  }
  const { base, updates } = transcriptTail(transcript);
  const index = ix.rowIndex.get(id);
  const prior = index === undefined ? undefined : base.rows[index];
  // An open call may receive output after other calls have started. Keep
  // its position and header stable. Consecutive thoughts can be displayed
  // together, so only the last text row can grow independently.
  if (
    !work.interrupted &&
    !chunk.ended &&
    index !== undefined &&
    index >= base.finalRows &&
    !work.owned.has(base.rows) &&
    prior?.id === id &&
    prior.kind === row.kind &&
    prior.seqNo === row.seqNo &&
    (row.kind === 'tool'
      ? prior.kind === 'tool' &&
        prior.log === row.log &&
        prior.model.status === 'in_progress' &&
        row.model.status === 'in_progress' &&
        prior.model.headerLabel === row.model.headerLabel &&
        prior.model.headerPreview === row.model.headerPreview
      : index === base.rows.length - 1)
  ) {
    const next = HashMap.set(updates, id, { index, row });
    let rows: TranscriptView['rows'] | undefined;
    const content: TranscriptView = {
      get rows() {
        if (rows) return rows;
        const copy = base.rows.slice();
        for (const [, update] of next) copy[update.index] = update.row;
        if (HashMap.size(next) === 1 && index === copy.length - 1)
          continueRows(base.rows, copy);
        return (rows = copy);
      },
      stages: base.stages,
      finalRows: base.finalRows,
    };
    continuations.set(content, { base, updates: next });
    return content;
  }
  const next: TranscriptDraft = { ...transcript };
  upsertRow(work, next, row);
  return next;
}

/** A change of holder repaints open cards. Losing the holder also
 *  interrupts any compaction left open. */
export function refreshTranscript(
  work: TranscriptWork,
  transcript: TranscriptView,
): TranscriptView {
  const { ix } = work;
  let next: TranscriptDraft | undefined;
  for (const slot of openSlots(ix)) {
    if (slot.kind !== 'tool') continue;
    const row = slotRow(slot, work);
    if (!row) continue;
    next ??= { ...transcript };
    upsertRow(work, next, row);
  }
  if (work.interrupted && ix.compactions) {
    next ??= { ...transcript };
    finishCompactions(work, next);
  }
  return next ?? transcript;
}
