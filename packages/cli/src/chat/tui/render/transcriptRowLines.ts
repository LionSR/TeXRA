// Terminal paint of a shared transcript row's body.
//
// `@texra-ai/worldline/transcript` carries every text untruncated; this
// module is where the terminal spends its own budget
// — a head/tail line slice with a `N lines hidden` marker, and a terminal-safe pass
// over text a producer wrote. Nothing here truncates the model.

import { countLines } from '@texra-ai/worldline/schemas';
import {
  elideText,
  transcriptText,
  type TranscriptText,
} from '@texra-ai/worldline/transcript';
import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import { hiddenRowsText } from '@cli/tui/overflowText';
import { hangingIndent, TOOL_OUTPUT_PREFIX } from '@cli/tui/ui/glyphs';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { errorRowText } from '@ui/copy/modelAccess';

// A body block can be arbitrarily large (a 50 KB tool dump, a long error
// payload). Finalized scrollback and the live region show a head+tail slice
// with a `… N lines hidden` marker; the untruncated text stays on the row and is
// printed in full by the ctrl+t reader. Tune head/tail here.
const ROW_BODY_HEAD_LINES = 6;
const ROW_BODY_TAIL_LINES = 3;

const UNBOUNDED_BUDGET = {
  headLines: Number.POSITIVE_INFINITY,
  tailLines: 0,
} as const;

// Sanitized once per text, and before the line split: the pass turns `\r`
// into a line break, so the elision budget must count the lines that paint.
const SAFE_TEXT_CACHE = new WeakMap<TranscriptText, TranscriptText>();

function safeTranscriptText(text: TranscriptText): TranscriptText {
  let safe = SAFE_TEXT_CACHE.get(text);
  if (safe === undefined) {
    safe = transcriptText(safeTerminalText(text.full));
    SAFE_TEXT_CACHE.set(text, safe);
  }
  return safe;
}

/** Terminal-safe head/tail slice of one text, with the hidden-line marker in
 *  between. */
export function elidedTextLines(
  text: TranscriptText,
  elide: boolean,
): readonly string[] {
  const { head, tail, hiddenLines } = elideText(
    safeTranscriptText(text),
    elide
      ? { headLines: ROW_BODY_HEAD_LINES, tailLines: ROW_BODY_TAIL_LINES }
      : UNBOUNDED_BUDGET,
  );
  return hiddenLines === 0
    ? head
    : [...head, hiddenLinesMarker(hiddenLines), ...tail];
}

/** Where an elided body's hidden lines went: the Ctrl-T reader. */
function hiddenLinesMarker(count: number): string {
  return `${hiddenRowsText(count, 'line')} (Ctrl-T to view full output)`;
}

/** Align the body of a tool block under its first line. */
export const TOOL_OUTPUT_INDENT = hangingIndent(TOOL_OUTPUT_PREFIX);

/** Open a block with the corner glyph and indent its continuation rows. */
export function cornerBlock(lines: readonly string[]): string[] {
  return lines.map((line, index) =>
    index === 0
      ? `${TOOL_OUTPUT_PREFIX}${line}`
      : `${TOOL_OUTPUT_INDENT}${line}`,
  );
}

/**
 * The rows a transcript entry paints beneath its headline. Returns terminal-
 * safe, unwrapped lines already carrying their corner/indent gutter; the
 * caller wraps them to its own width.
 */
export function transcriptRowBodyLines(
  row: TranscriptRow,
  elide: boolean,
): readonly string[] {
  switch (row.kind) {
    case 'thinking':
      return cornerBlock(elidedTextLines(row.text, elide));
    case 'error': {
      // The headline and the reason say what failed. The reader shows the
      // diagnostics.
      const { reason, detailText } = errorRowText(row);
      if (!elide) return cornerBlock(elidedTextLines(detailText, false));
      const hiddenLines = countLines(safeTranscriptText(detailText).full);
      return cornerBlock([
        ...(reason === undefined ? [] : [safeTerminalText(reason)]),
        ...(hiddenLines > 0 ? [hiddenLinesMarker(hiddenLines)] : []),
      ]);
    }
    case 'contextManagement':
      return cornerBlock(
        row.items.map((item) =>
          safeTerminalText(`${item.label}: ${item.value}`),
        ),
      );
    case 'progressStatus':
    case 'assistant':
    case 'user':
    case 'tool':
    case 'webSearch':
    case 'compactionActivity':
    case 'log':
      return [];
  }
}
