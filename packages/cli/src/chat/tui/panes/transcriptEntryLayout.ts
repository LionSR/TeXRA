// Declarative conversation-entry geometry shared by Ink renderers, viewport
// budgeting, static scrollback, and print-once full output.

import stringWidth from 'string-width';
import {
  fitsTerminalLine,
  wrapAnsiToWidth,
  wrappedRowCount,
} from '@cli/tui/ansiWrap';
import {
  ERROR_ENTRY_PREFIX,
  NOTICE_ENTRY_PREFIX,
  STATUS_DOT,
  hangingIndent,
  TOOL_OUTPUT_PREFIX,
  USER_ENTRY_PREFIX,
} from '@cli/tui/ui/glyphs';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { RESPONSE_CUT_NOTE } from '@ui/copy/responseCut';
import { COMPACTION_ACTIVITY_TONE } from '@ui/copy/runStatus';
import {
  plainParagraphLine,
  renderAnsiMarkdown,
  type DisplayLines,
} from '../render/ansiMarkdown';
import {
  TOOL_OUTPUT_INDENT,
  transcriptRowBodyLines,
} from '../render/transcriptRowLines';
import {
  isRenderableTranscriptEntry,
  transcriptRowHeadline,
} from './transcriptEntries';
import { toolUseDisplayLines, toolUseMarginBottomRows } from './toolRenderers';
import type { TranscriptRowKind } from '@texra-ai/worldline/transcript';

const USER_ENTRY_MARGIN_TOP_ROWS = 1;
const USER_ENTRY_MARGIN_BOTTOM_ROWS = 1;
const ASSISTANT_ENTRY_MARGIN_BOTTOM_ROWS = 0;
const LIVE_TAIL_ROWS = 24;

/**
 * The surface a row is laid out for; each owns its whole answer.
 * - `live`: the redrawn region, a streaming answer's tail and tool rows
 *   elided to the terminal's budget.
 * - `printed`: a finalized row Ink prints once to scrollback, its body
 *   elided; a tool row there is painted by `ToolUseRow`, as in `live`.
 * - `reader`: the print-once full text (the transcript reader, an attached
 *   task), tool output in full.
 */
type TranscriptEntryLayoutMode = 'live' | 'printed' | 'reader';

interface RowGeometry {
  readonly firstPrefix: string;
  readonly continuationPrefix: string;
  readonly inset: number;
  readonly marginBottomRows: number;
  readonly marginTopRows: number;
}

const PROSE_GEOMETRY: RowGeometry = {
  firstPrefix: '',
  continuationPrefix: '',
  inset: 0,
  marginBottomRows: ASSISTANT_ENTRY_MARGIN_BOTTOM_ROWS,
  marginTopRows: 0,
};

// Compact informational rows (thinking, web search/fetch, usage, context
// management, status). The `●` is the marker every
// one-line activity row leads with; detail rows paint it dim, so they stay
// distinct from the bold, status-colored tool header that shares the glyph.
const DETAIL_GEOMETRY: RowGeometry = {
  firstPrefix: `${STATUS_DOT} `,
  continuationPrefix: '  ',
  inset: 0,
  marginBottomRows: 0,
  marginTopRows: 0,
};

/** Terminal geometry per row kind. Exhaustive by construction, so a new kind
 *  has to declare where it sits before it can be painted. */
const ROW_GEOMETRY = {
  compactionActivity: {
    firstPrefix: '',
    continuationPrefix: '  ',
    inset: 0,
    marginBottomRows: 0,
    marginTopRows: 0,
  },
  assistant: PROSE_GEOMETRY,
  log: PROSE_GEOMETRY,
  thinking: DETAIL_GEOMETRY,
  webSearch: DETAIL_GEOMETRY,
  contextManagement: DETAIL_GEOMETRY,
  progressStatus: DETAIL_GEOMETRY,
  error: {
    firstPrefix: ERROR_ENTRY_PREFIX,
    continuationPrefix: hangingIndent(ERROR_ENTRY_PREFIX),
    inset: 2,
    marginBottomRows: 0,
    marginTopRows: 0,
  },
  tool: {
    firstPrefix: '',
    continuationPrefix: '',
    inset: 0,
    marginBottomRows: 0,
    marginTopRows: 0,
  },
  user: {
    firstPrefix: USER_ENTRY_PREFIX,
    continuationPrefix: hangingIndent(USER_ENTRY_PREFIX),
    inset: 2,
    marginBottomRows: USER_ENTRY_MARGIN_BOTTOM_ROWS,
    marginTopRows: USER_ENTRY_MARGIN_TOP_ROWS,
  },
} as const satisfies Record<TranscriptRowKind, RowGeometry>;

export interface TranscriptEntryLayout {
  readonly columns: number;
  readonly inset: number;
  readonly lines: readonly string[];
  readonly marginBottomRows: number;
  readonly marginTopRows: number;
  readonly kind: TranscriptRowKind;
  readonly note?: string;
}

export function transcriptColumns(width: number, inset = 0): number {
  return Math.max(1, Math.floor(width) - inset);
}

function wrapWithPrefix(
  body: string,
  columns: number,
  firstPrefix: string,
  continuationPrefix: string,
): readonly string[] {
  // Budget against the wider gutter: an activity row indents continuations
  // further than its first line, so wrapping to the first prefix alone would
  // push every wrapped row past `columns` and let the terminal re-wrap it.
  // Distinct prefixes are the terminal's own one-column glyphs and
  // spaces. A repeated indent can contain arbitrary Unicode whitespace.
  const gutter =
    firstPrefix === continuationPrefix
      ? stringWidth(firstPrefix)
      : Math.max(firstPrefix.length, continuationPrefix.length);
  const width = Math.max(1, columns - gutter);
  return wrapAnsiToWidth(body, width)
    .split('\n')
    .map(
      (line, index) =>
        `${index === 0 ? firstPrefix : continuationPrefix}${line}`,
    );
}

function leadingWhitespacePrefix(line: string): string {
  return line.match(/^\s+/)?.[0] ?? '';
}

function wrapDisplayLine(line: string, columns: number): readonly string[] {
  if (line.startsWith(TOOL_OUTPUT_PREFIX)) {
    return wrapWithPrefix(
      line.slice(TOOL_OUTPUT_PREFIX.length),
      columns,
      TOOL_OUTPUT_PREFIX,
      TOOL_OUTPUT_INDENT,
    );
  }
  const indent = leadingWhitespacePrefix(line);
  // An indent past half the pane (a compiler's caret line, deep JSON) would
  // leave a column or two to wrap in and rows wider than the pane.
  const half = Math.floor(columns / 2);
  const prefix = stringWidth(indent) > half ? ' '.repeat(half) : indent;
  return wrapWithPrefix(line.slice(indent.length), columns, prefix, prefix);
}

function wrapDisplayLines(
  lines: readonly string[],
  columns: number,
): readonly string[] {
  let wrapped: string[] | undefined;
  for (const [index, line] of lines.entries()) {
    if (fitsTerminalLine(line, columns)) {
      wrapped?.push(line);
    } else {
      wrapped ??= lines.slice(0, index);
      for (const part of wrapDisplayLine(line, columns)) wrapped.push(part);
    }
  }
  return wrapped ?? lines;
}

function liveAssistantDisplayLines(
  text: string,
  columns: number,
): readonly string[] {
  // Bound the work even for one long line. Newlines separate independent
  // wraps, so stop as soon as the visible rows are full.
  const budget = columns * LIVE_TAIL_ROWS * 2;
  // Start at a line break, or a whole number of budgets into a line longer
  // than one. A start counted back from the end moves with every character
  // that arrives, and the rows on screen would wrap anew each frame.
  const cut = Math.max(0, text.length - budget);
  const lineStart = cut === 0 ? 0 : text.lastIndexOf('\n', cut - 1) + 1;
  const start = lineStart + Math.floor((cut - lineStart) / budget) * budget;
  const lines = text.slice(start).split('\n');
  const visible: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const remaining = LIVE_TAIL_ROWS - visible.length;
    if (remaining === 0) break;
    const wrapped = wrapAnsiToWidth(lines[i], columns).split('\n');
    visible.unshift(...wrapped.slice(-remaining));
  }
  return visible;
}

/**
 * The body block a row paints beneath its headline: the shared row's own
 * untruncated texts, elided to this terminal's head/tail budget where the
 * surface does not show it whole.
 */
function entryBodyLines(
  row: TranscriptRow,
  mode: TranscriptEntryLayoutMode,
  columns: number,
): readonly string[] {
  const lines = transcriptRowBodyLines(row, mode !== 'reader');
  if (lines.length === 0) return lines;
  // The body hangs under the headline, in the kind's own continuation gutter.
  const gutter = ROW_GEOMETRY[row.kind].continuationPrefix;
  const width = Math.max(1, columns - stringWidth(gutter));
  return wrapDisplayLines(lines, width).map((line) => `${gutter}${line}`);
}

function cutNote(row: TranscriptRow): string | undefined {
  return row.kind === 'assistant' && row.cut !== undefined
    ? RESPONSE_CUT_NOTE[row.cut]
    : undefined;
}

/** Text at the content width. Readers do not need a card's preview
 *  or its margins to paginate the full output. */
function transcriptEntryLines(
  row: TranscriptRow,
  mode: TranscriptEntryLayoutMode,
  columns: number,
  previous?: DisplayLines,
): DisplayLines {
  const headline = transcriptRowHeadline(row);
  switch (row.kind) {
    case 'assistant':
    case 'log': {
      if (row.kind === 'log' && row.origin === 'local') {
        return {
          columns,
          lines: wrapWithPrefix(
            headline,
            columns,
            NOTICE_ENTRY_PREFIX,
            hangingIndent(NOTICE_ENTRY_PREFIX),
          ),
        };
      }
      const result =
        mode === 'live'
          ? { columns, lines: liveAssistantDisplayLines(headline, columns) }
          : renderAnsiMarkdown(headline, columns, previous);
      // The cut note prints separately in dim text in scrollback.
      const note = mode === 'printed' ? undefined : cutNote(row);
      return note
        ? {
            ...result,
            lines: [
              ...result.lines,
              ...wrapAnsiToWidth(note, columns).split('\n'),
            ],
          }
        : result;
    }
    case 'tool':
      // Rich rows keep each display line on one terminal row; the reader's
      // full output is plain text, wrapped here.
      return {
        columns,
        lines:
          mode === 'reader'
            ? wrapDisplayLines(toolUseDisplayLines(row, { mode }), columns)
            : toolUseDisplayLines(row, { width: columns }),
      };
    default: {
      const geometry = ROW_GEOMETRY[row.kind];
      return {
        columns,
        lines: [
          ...wrapWithPrefix(
            headline,
            columns,
            row.kind === 'compactionActivity'
              ? `${TONE_PAINT[COMPACTION_ACTIVITY_TONE[row.block.status]].marker} `
              : geometry.firstPrefix,
            geometry.continuationPrefix,
          ),
          ...entryBodyLines(row, mode, columns),
        ],
      };
    }
  }
}

// A replaced row takes its layout with it. Reopening at the same width
// reuses the lines. A new width can still use the rendered Markdown body.
const entryLinesCache = new WeakMap<TranscriptRow, DisplayLines>();

/** One reader entry, including any cut note. Plain answers that already
 *  fit need only the source string and never enter either layout cache. */
export function readerEntryLines(
  row: TranscriptRow,
  columns: number,
): readonly string[] {
  if (row.kind === 'assistant' && row.cut === undefined) {
    const plain = plainParagraphLine(row.text.full, columns);
    if (plain !== undefined) return [plain];
  }
  let memo = entryLinesCache.get(row);
  if (!memo || memo.columns !== columns) {
    memo = isRenderableTranscriptEntry(row)
      ? transcriptEntryLines(row, 'reader', columns, memo)
      : { columns, lines: [] };
    entryLinesCache.set(row, memo);
  }
  return memo.lines;
}

/** Separator rows an entry offers to the row below it. */
function transcriptEntryMarginBottomRows(
  row: TranscriptRow,
  width?: number,
): number {
  if (row.kind === 'tool') return toolUseMarginBottomRows(row, width);
  return ROW_GEOMETRY[row.kind].marginBottomRows;
}

export function transcriptEntryLayout(
  row: TranscriptRow,
  {
    mode,
    previousEntry,
    width,
  }: {
    readonly mode: TranscriptEntryLayoutMode;
    /** The row rendered directly above this one, when the caller knows it.
     *  Yoga does not collapse adjacent margins, so without this a boundary
     *  where both sides declare a separator costs two blank rows instead of
     *  one (user to user). */
    readonly previousEntry?: TranscriptRow;
    readonly width: number;
  },
): TranscriptEntryLayout {
  const base = ROW_GEOMETRY[row.kind];
  const inset = base.inset;
  const marginTopRows =
    previousEntry === undefined
      ? base.marginTopRows
      : Math.max(
          0,
          base.marginTopRows - transcriptEntryMarginBottomRows(previousEntry),
        );
  const columns = transcriptColumns(width, inset);
  const marginBottomRows = transcriptEntryMarginBottomRows(
    row,
    mode === 'reader' ? undefined : columns,
  );
  return {
    columns,
    lines: transcriptEntryLines(row, mode, columns).lines,
    note: mode === 'printed' ? cutNote(row) : undefined,
    inset,
    marginBottomRows,
    marginTopRows,
    kind: row.kind,
  };
}

/** Full-fidelity text layout for a transcript snapshot printed to scrollback.
 *  `previousEntry` is the row printed above, for a caller that prints the
 *  margins too. */
export function fullTranscriptEntryLayout(
  row: TranscriptRow,
  width: number,
  previousEntry?: TranscriptRow,
): TranscriptEntryLayout {
  // Ordinary Ink rows spend this inset as paddingX. Printed text has no Box
  // padding, so add it back before the shared layout subtracts it.
  const printWidth = width + ROW_GEOMETRY[row.kind].inset;
  return transcriptEntryLayout(row, {
    mode: 'reader',
    previousEntry,
    width: printWidth,
  });
}

export function transcriptEntryLayoutRows(
  layout: TranscriptEntryLayout,
): number {
  return (
    Math.max(1, layout.lines.length) +
    (layout.note ? wrappedRowCount(layout.note, layout.columns) : 0) +
    layout.marginTopRows +
    layout.marginBottomRows
  );
}

export function boundedTranscriptEntryLayout(
  layout: TranscriptEntryLayout,
  maxRows: number,
): TranscriptEntryLayout {
  const rows = Math.max(1, maxRows);
  // Existing bounded tool rows omit their unbounded separators; user
  // bands retain margins whenever one content row still fits.
  const isUserRole = layout.kind === 'user';
  const marginRows = isUserRole
    ? layout.marginTopRows + layout.marginBottomRows
    : 0;
  const includeMargins = rows > marginRows;
  const contentRows = Math.max(1, rows - (includeMargins ? marginRows : 0));
  return {
    ...layout,
    lines: layout.lines.slice(-contentRows),
    marginBottomRows:
      isUserRole && includeMargins ? layout.marginBottomRows : 0,
    marginTopRows: isUserRole && includeMargins ? layout.marginTopRows : 0,
  };
}
