/**
 * Reads and live inputs over a run's transcript working state: live text
 * chunks, repainting open cards, and finishing open compactions.
 */
import type { TextChunk } from '@shared/schemas';
import { toolCallTexts } from '@shared/toolUse';
import { isFinalRow, rowHeadline } from '@shared/transcript/transcriptRow';
import { shownText } from '@shared/transcript/projectTranscriptRow';
import {
  transcriptText,
  type TranscriptText,
} from '@shared/transcript/transcriptText';
import { finalizeCompactionActivities } from '@shared/runs/compactionActivityProjection';

import { STREAMING_TEXT_ROW_KIND } from './transcriptLogRows';
import {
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
  { rows, finalRows }: TranscriptView,
  last: TranscriptIndexes['last'],
): string | undefined {
  const conversation = Math.max(last.user ?? -1, last.assistant ?? -1);
  for (let i = conversation; i >= 0; i -= 1) {
    const row = rows[i];
    if (
      row.kind === 'user' ||
      (row.kind === 'assistant' &&
        (i < finalRows || isFinalRow(row, i < rows.length - 1)))
    ) {
      const line = nonEmpty(rowHeadline(row));
      if (line) return line;
    }
  }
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
  while (index < rows.length) {
    const row = rows[index];
    if (!isFinalRow(row, index < rows.length - 1)) {
      // Bridge cleanup can still replace a planned/running compaction after
      // a cancellation, so it finishes only on its own typed terminal state,
      // never on the final stream status.
      if (row.kind === 'compactionActivity' || !turnOver) break;
    }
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
  {
    readonly start: TranscriptView;
    readonly row: TranscriptView['rows'][number];
  }
>();

/** The sole change since `before`, when the last open row received more
 * text. The preceding rows, last row’s id and sequence numbers, stages and
 * printable prefix are unchanged, even if a reader missed several frames.
 * Otherwise read the current transcript. */
export function changedLastRow(
  before: TranscriptView,
  current: TranscriptView,
) {
  if (before === current) return undefined;
  const change = continuations.get(current);
  if (change && change.start === (continuations.get(before)?.start ?? before))
    return change.row;
  return undefined;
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
    if (ix.closed) return undefined;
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
    let shown: TranscriptText | undefined;
    if (slot?.kind === 'text') {
      const before = previous?.shown?.full;
      if (before && grows && chunk.from === held.length) {
        const full = before.length === held.length ? raw : before + chunk.text;
        shown = transcriptText(full);
      } else shown = shownText(raw);
    }
    ix.live.set(id, { raw, shown });
  }
  // Output can precede its card. A blank stream has no row yet.
  if (!slot) return undefined;
  const row = slotRow(slot, work);
  if (!row) return undefined;
  const change = continuations.get(transcript);
  const start = change?.start ?? transcript;
  const last = change?.row ?? transcript.rows.at(-1);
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
    start.finalRows < start.rows.length
  ) {
    let rows: TranscriptView['rows'] | undefined;
    const content: TranscriptView = {
      get rows() {
        return (rows ??= start.rows.with(-1, row));
      },
      stages: start.stages,
      finalRows: start.finalRows,
    };
    continuations.set(content, { start, row });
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
