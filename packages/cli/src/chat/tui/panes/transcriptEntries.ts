import { stripVTControlCharacters } from 'node:util';

import {
  paintsNothing,
  rowHeadline,
  type TranscriptRowKind,
} from '@texra-ai/worldline/transcript';
import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { messageSenderHeading } from '@ui/copy/messageSender';
import { errorRowText } from '@ui/copy/modelAccess';

/**
 * The headline a row leads with: the one line its terminal paint starts from.
 * Body lines come from the row itself (`transcriptRowBodyLines`) at the
 * painter's own width — nothing is cut here.
 *
 * Memoized on the row object, which the session view replaces (never mutates) when its
 * content changes, so a hit is always current and a dropped row takes its
 * cache slot with it. Without the memo the renderable/split/scan walks would
 * re-run the terminal-sanitize pass for every row on every frame.
 */
const HEADLINE_CACHE = new WeakMap<TranscriptRow, string>();

export function transcriptRowHeadline(row: TranscriptRow): string {
  const cached = HEADLINE_CACHE.get(row);
  if (cached !== undefined) return cached;
  const headline = deriveTranscriptRowHeadline(row);
  HEADLINE_CACHE.set(row, headline);
  return headline;
}

/** The shared {@link rowHeadline}, sanitized for the terminal where a row
 *  carries process text. */
function deriveTranscriptRowHeadline(row: TranscriptRow): string {
  switch (row.kind) {
    case 'log':
      return safeTerminalText(row.text.full);
    case 'error':
      return safeTerminalText(errorRowText(row).summary);
    case 'progressStatus':
      return safeTerminalText(row.summary.full);
    case 'user': {
      // A received message is headed by its sender unless it names it
      // itself; the person's is not.
      const text = rowHeadline(row);
      const heading = row.sender && messageSenderHeading(row.sender, text);
      return heading === undefined
        ? text
        : `${safeTerminalText(heading)}\n${text}`;
    }
    default:
      return rowHeadline(row);
  }
}

/**
 * Row kinds the terminal paints as a typed widget rather than as a headline,
 * so an empty headline is not an empty row: an attachment load and a compact
 * detail row are rows because the projector said so, and the terminal never
 * re-decides membership (a file list whose entries all failed to load is
 * exactly the case a reader must see). Exhaustive by construction, so a new
 * row kind has to state which side it is on.
 */
const ROW_KIND_IS_WIDGET = {
  assistant: false,
  compactionActivity: false,
  error: false,
  log: false,
  user: false,
  contextManagement: true,
  progressStatus: true,
  thinking: true,
  tool: true,
  webSearch: true,
} as const satisfies Record<TranscriptRowKind, boolean>;

/** A text row whose headline still paints once the terminal's own passes
 *  ran: the projector drops text rows that paint nothing on any host, but
 *  the control-sequence strip can leave one painting
 *  nothing (model text that leads with escapes), and a user row may carry
 *  no text. */
export function isRenderableTranscriptEntry(row: TranscriptRow): boolean {
  if (ROW_KIND_IS_WIDGET[row.kind]) return true;
  return !paintsNothing(stripVTControlCharacters(transcriptRowHeadline(row)));
}

/** The final prefix goes to scrollback, except a prompt still waiting for
 *  its first visible continuation. Only the last renderable row can be
 *  that prompt, even when trailing control sequences paint nothing. */
export function scrollbackEnd(
  rows: readonly TranscriptRow[],
  from: number,
  finalRows: number,
  working: boolean,
): number {
  const end = Math.min(finalRows, rows.length);
  if (from >= end) return from;
  if (!working) return end;
  const last = rows.findLastIndex(isRenderableTranscriptEntry);
  return last >= from && last < end && rows[last].kind === 'user' ? last : end;
}

/** The new rows for append-only scrollback and the position to resume at. */
export function printableFinalRows(
  rows: readonly TranscriptRow[],
  from: number,
  finalRows: number,
  working: boolean,
): { readonly rows: readonly TranscriptRow[]; readonly through: number } {
  const through = scrollbackEnd(rows, from, finalRows, working);
  return {
    rows: rows.slice(from, through).filter(isRenderableTranscriptEntry),
    through,
  };
}
