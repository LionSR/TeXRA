import { stripVTControlCharacters } from 'node:util';

import {
  isScriptCall,
  paintsNothing,
  rowHeadline,
  type TranscriptRowKind,
} from '@texra-ai/worldline/transcript';
import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import type { ConversationRows } from '../state/transcript';
import { messageSenderHeading } from '@ui/copy/messageSender';
import { errorRowText } from '@ui/copy/modelAccess';

// Keep only the headlines that need terminal sanitizing or a sender label.
// Ordinary model replies already carry the full text the terminal needs.
const HEADLINE_CACHE = new WeakMap<TranscriptRow, string>();

/** The shared headline, sanitized where a row carries process text. */
export function transcriptRowHeadline(row: TranscriptRow): string {
  const cached = HEADLINE_CACHE.get(row);
  if (cached !== undefined) return cached;
  let headline: string;
  switch (row.kind) {
    case 'log':
      headline = safeTerminalText(row.text.full);
      break;
    case 'error':
      headline = safeTerminalText(errorRowText(row).summary);
      break;
    case 'progressStatus':
      headline = safeTerminalText(row.summary.full);
      break;
    case 'user': {
      const text = rowHeadline(row);
      // A received message can already name its sender.
      if (!row.sender) return text;
      const heading = messageSenderHeading(row.sender, text);
      headline =
        heading === undefined ? text : `${safeTerminalText(heading)}\n${text}`;
      break;
    }
    default:
      return rowHeadline(row);
  }
  HEADLINE_CACHE.set(row, headline);
  return headline;
}

const CONTROL = /\p{Control}/u;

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
  const text = transcriptRowHeadline(row);
  // A visible first character cannot be consumed by a later escape. Avoid
  // stripping an entire streaming answer to decide if its tail can paint.
  const first = text[0] ?? '';
  return (
    (!CONTROL.test(first) && !paintsNothing(first)) ||
    !paintsNothing(stripVTControlCharacters(text))
  );
}

/**
 * Whether the conversation (the live region and scrollback) paints the row.
 * A script's calls belong to its stage: the conversation shows the script's
 * own card, Ctrl-O lists the calls, and the Ctrl-T reader prints the whole
 * transcript. Keeping them out of the conversation leaves its stage a single
 * concise surface instead of dozens of sibling tool rows.
 */
export function isConversationTranscriptEntry(row: TranscriptRow): boolean {
  return !isScriptCall(row) && isRenderableTranscriptEntry(row);
}

/** The final prefix goes to scrollback, except a prompt still waiting for
 *  its first visible continuation. Only the last conversation row can be
 *  that prompt, even when trailing control sequences paint nothing. */
export function scrollbackEnd(
  { length, finalRows, working, rowAt }: ConversationRows,
  from: number,
): number {
  const end = Math.min(finalRows, length);
  if (from >= end) return from;
  if (!working) return end;
  for (let i = length - 1; i >= from; i--) {
    const row = rowAt(i);
    if (isConversationTranscriptEntry(row))
      return i < end && row.kind === 'user' ? i : end;
  }
  return end;
}
