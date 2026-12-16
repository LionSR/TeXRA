/**
 * Reads and live inputs over a run's transcript working state: live text
 * chunks, repainting open cards, and finishing open compactions.
 */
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
import { finalizeCompactionActivities } from '@shared/runs/compactionActivityProjection';

import { STREAMING_TEXT_ROW_KIND } from './transcriptLogRows';
import {
  hideStream,
  markFinal,
  openSlots,
  rememberSlot,
  open,
  slotRow,
  takesLiveText,
  upsertCompactionRows,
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
 *  newest operational summary for a run without conversation. */
function latestLine(
  { rows }: TranscriptView,
  last: TranscriptIndexes['last'],
): string | undefined {
  const message = last.message ?? -1;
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
  return undefined;
}

interface TranscriptUpdate {
  readonly run: RunView;
  readonly content: TranscriptView;
}

/**
 * Read the run summary from the transcript and its indexes.
 * Advance `finalRows`, the contiguous leading prefix of finished rows: an
 * append-only scrollback prints rows in order, so a row is finished for
 * printing only once every row before it is. Only the tail past the previous
 * frontier is walked. A run whose turn is over finishes every open row
 * except a compaction block, which cleanup can still replace.
 */
export function withTranscript(
  { ix, interrupted: turnOver }: TranscriptWork,
  run: RunView,
  transcript: TranscriptView,
): TranscriptUpdate {
  const { rows, finalRows } = transcript;
  let index = finalRows;
  let stop: number | undefined;
  while (index < rows.length) {
    const row = rows[index];
    if (!isFinalRow(row)) {
      // A cancellation can still replace a running compaction afterwards.
      if (row.kind === 'compactionActivity' || !turnOver) break;
    }
    // A stream beginning with whitespace already has a position. A later
    // row cannot print before it just because its text is still invisible.
    if (!turnOver && ix.live.size) {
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
    // Interruption can make a streaming answer printable without a response.
    if (row.kind === 'assistant' && row.streaming)
      ix.last.message = Math.max(ix.last.message ?? -1, index);
    index += 1;
  }
  if (index !== finalRows) transcript = { ...transcript, finalRows: index };
  const thinking = rows[ix.last.thinking ?? -1];
  const thinkingActive =
    !turnOver && thinking?.kind === 'thinking' && thinking.streaming;
  const compactingActive =
    !turnOver &&
    ix.compactionState.blocks.some((block) => block.status === 'running');
  const line = latestLine(transcript, ix.last) ?? run.latestLine;
  const summary =
    run.toolCalls === ix.toolCalls &&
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
  return { run: summary, content: transcript };
}

// Consecutive fragments share the same starting snapshot. Keep only the
// initial row array and the newest row, even when a reader skips frames.
const continuations = new WeakMap<
  TranscriptView,
  { readonly base: TranscriptView; readonly last: TranscriptRow }
>();

/** Read the last row without copying the conversation. Two snapshots
 * with the same base differ at most in the last open row's text.
 * The row's id and sequence numbers, stages and printable prefix stay
 * fixed even when a reader skips intermediate updates. */
export function transcriptTail(view: TranscriptView): {
  readonly base: TranscriptView;
  readonly last: TranscriptRow | undefined;
} {
  return continuations.get(view) ?? { base: view, last: view.rows.at(-1) };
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
): TranscriptUpdate | undefined {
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
      base: open({ ix, at: run.lastTimestamp }, id, false),
      rowKind: STREAMING_TEXT_ROW_KIND[chunk.kind],
      text: '',
    };
    rememberSlot(ix, slot);
  } else if (!grows && chunk.ended === undefined) return undefined;
  const raw = grows ? held.slice(0, chunk.from) + chunk.text : held;
  if (slot?.kind === 'text' && chunk.ended) {
    slot.base = markFinal(ix, slot.base);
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
    return withTranscript(work, run, next);
  }
  const { base, last } = transcriptTail(transcript);
  // Text in the still-open last row leaves the
  // headline, activity and printable prefix unchanged. Only a reader
  // asking for all the rows needs an array with the replacement in it.
  if (
    !work.interrupted &&
    !chunk.ended &&
    last?.id === id &&
    last.kind === row.kind &&
    last.seqNo === row.seqNo &&
    last.finalSeqNo === row.finalSeqNo &&
    (row.kind !== 'tool' ||
      (last.kind === 'tool' &&
        last.log === row.log &&
        last.model.status === 'in_progress' &&
        row.model.status === 'in_progress')) &&
    base.finalRows < base.rows.length
  ) {
    let rows: TranscriptView['rows'] | undefined;
    const content: TranscriptView = {
      get rows() {
        return (rows ??= base.rows.with(-1, row));
      },
      stages: base.stages,
      finalRows: base.finalRows,
    };
    continuations.set(content, { base, last: row });
    return { run, content };
  }
  const next: TranscriptDraft = { ...transcript };
  upsertRow(work, next, row);
  return withTranscript(work, run, next);
}

/** A change of holder repaints open cards. Losing the holder also
 *  interrupts any compaction left open. */
export function refreshTranscript(
  run: RunView,
  work: TranscriptWork,
  transcript: TranscriptView,
): TranscriptUpdate {
  const { ix } = work;
  let next: TranscriptDraft | undefined;
  for (const slot of openSlots(ix)) {
    if (slot.kind !== 'tool') continue;
    const row = slotRow(slot, work);
    if (!row) continue;
    next ??= { ...transcript };
    upsertRow(work, next, row);
  }
  if (work.interrupted) {
    const changed = finalizeCompactionActivities(ix.compactionState);
    if (changed.length) {
      next ??= { ...transcript };
      upsertCompactionRows(work, next, changed);
    }
  }
  return withTranscript(work, run, next ?? transcript);
}
