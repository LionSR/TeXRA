/**
 * Reads and live inputs over a run's transcript working state: live text
 * chunks, repainting open cards, and finishing open compactions.
 */
import { type TextChunk } from '@shared/schemas';
import { finalizeCompactionActivities } from '@shared/runs/compactionActivityProjection';

import { STREAMING_TEXT_ROW_KIND } from './transcriptLogRows';
import {
  markFinal,
  open,
  slotRow,
  takesLiveText,
  upsertCompactionRows,
  upsertRow,
  type TranscriptDraft,
  type TranscriptWork,
} from './transcriptState';
import type { TranscriptView } from './sessionView';

// ---------------------------------------------------------------------------
// Live text
// ---------------------------------------------------------------------------

/** What a live chunk did: nothing, moved the held text without a row to
 *  paint, or repainted a row into `transcript`. */
type LiveTextOutcome =
  | { readonly outcome: 'ignored' }
  | { readonly outcome: 'held' }
  | { readonly outcome: 'repainted'; readonly transcript: TranscriptView };

const IGNORED: LiveTextOutcome = Object.freeze({ outcome: 'ignored' });
const HELD: LiveTextOutcome = Object.freeze({ outcome: 'held' });

/**
 * Apply one live chunk: its text is ignored when its `to` is not past the
 * text held, otherwise the held text is truncated at `from` and the chunk
 * appended, so a redelivery in any order is a no-op and a `from: 0` chunk
 * replaces the row. A model's stream (`kind`) opens its row on its first
 * chunk, at `at`, unless its run has stopped running, and an `ended` one
 * closes it on the text held: a response never filled it, so nothing stores
 * that text. The row is painted anew from its slot and the text held, as
 * its own event paints it. Durable text wins: a row whose finalizing event
 * has been applied takes no chunk.
 */
export function applyLiveText(
  transcript: TranscriptView,
  work: TranscriptWork,
  chunk: TextChunk,
  at: number,
): LiveTextOutcome {
  const { ix } = work;
  const id = chunk.rowId;
  let slot = ix.slots.get(id);
  if (slot && !takesLiveText(slot)) return IGNORED;
  const held = ix.live.get(id) ?? '';
  const grows = chunk.to > held.length;
  if (grows && chunk.from > held.length) {
    throw new Error(
      `text chunk for ${chunk.runId}/${id} starts at ${chunk.from}, past the ${held.length} characters held`,
    );
  }
  if (slot === undefined && chunk.kind !== undefined) {
    if (ix.closed) return IGNORED;
    slot = {
      kind: 'text',
      base: open({ ix, at, debug: work.debug }, id, false),
      rowKind: STREAMING_TEXT_ROW_KIND[chunk.kind],
      text: '',
      running: true,
    };
    ix.slots.set(id, slot);
  } else if (!grows && chunk.ended === undefined) return IGNORED;
  const text = grows ? held.slice(0, chunk.from) + chunk.text : held;
  ix.live.set(id, text);
  if (slot?.kind === 'text' && chunk.ended === true) {
    slot.base = markFinal(ix, slot.base);
    slot.text = text;
    slot.running = false;
    ix.live.delete(id);
  }
  // A chunk ahead of its card: the card paints when its event is applied,
  // joined with this text. A stream whose text is still blank paints none.
  const row =
    slot && slotRow(slot, takesLiveText(slot) ? text : undefined, work);
  if (row === undefined) return HELD;
  const next: TranscriptDraft = { ...transcript };
  upsertRow(work, next, row);
  return { outcome: 'repainted', transcript: next };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * Paint the cards still open again, as `work.interrupted` now reads them:
 * the run's holder went away, or a resume took the run up again. A waiting
 * or ended run has no open card, its rows having closed them all.
 */
export function repaintOpenCards(
  transcript: TranscriptView,
  work: TranscriptWork,
): TranscriptView {
  const { ix } = work;
  let next: TranscriptDraft | undefined;
  for (const slot of ix.slots.values()) {
    if (slot.kind !== 'tool' || !takesLiveText(slot)) continue;
    const row = slotRow(slot, ix.live.get(slot.base.id), work);
    if (row === undefined) continue;
    next ??= { ...transcript };
    upsertRow(work, next, row);
  }
  return next ?? transcript;
}

/** Finish the compactions still open when the turn ends. */
export function finishOpenCompactions(
  transcript: TranscriptView,
  work: TranscriptWork,
): TranscriptView {
  const changed = finalizeCompactionActivities(work.ix.compactionState);
  if (changed.length === 0) return transcript;
  const next: TranscriptDraft = { ...transcript };
  upsertCompactionRows(work, next, changed);
  return next;
}
