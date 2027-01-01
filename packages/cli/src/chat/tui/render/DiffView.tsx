// Unified-diff renderer for tool cards: `diff` hunks render line by line as
// full-width added/removed bands with dim context rows (see DIFF_LINE_STYLE for the color rationale).

import { Chunk } from 'effect';
import { Box, Text } from 'ink';

import { formatHunkLines, type DiffHunk } from '@texra-ai/worldline/schemas';
import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import { wrapAnsiToWidth } from '@cli/tui/ansiWrap';
import { clampModalWidth } from '@cli/tui/ui/theme';

import {
  boundedScrollableLines,
  COMPACT_SCROLLABLE_CONTENT_ROWS,
  type ScrollableDisplayLine,
} from './scrollBounds';

export type DiffDisplayLine = ScrollableDisplayLine<
  'added' | 'context' | 'header' | 'removed'
>;

const NO_NEWLINE_MARKER = '\\';

export function diffDisplayLines(
  hunks: readonly DiffHunk[],
): DiffDisplayLine[] {
  return formatHunkLines(hunks)
    .filter((line) => !line.startsWith(NO_NEWLINE_MARKER))
    .map((raw): DiffDisplayLine => {
      // A hunk line starts with its marker, so only a header starts `@@`.
      if (raw.startsWith('@@')) return { kind: 'header', text: raw };
      // File text is producer text: strip what a terminal would execute.
      // A patch line is one row, so a CR (a CRLF file) opens no new one.
      const line = safeTerminalText(raw).replaceAll('\n', '');
      const marker = line.at(0);
      if (marker === '+') return { kind: 'added', text: line };
      if (marker === '-') return { kind: 'removed', text: line };
      return { kind: 'context', text: line };
    });
}

export function wrapDiffDisplayLines(
  lines: readonly DiffDisplayLine[],
  width: number,
): DiffDisplayLine[] {
  const diffWidth = clampModalWidth(width);
  return lines.flatMap((line) => {
    const wrapped = wrapAnsiToWidth(line.text, diffWidth);
    if (wrapped === line.text && !wrapped.includes('\n')) return line;
    return wrapped
      .split('\n')
      .map((text): DiffDisplayLine => ({ ...line, text }));
  });
}

/** The first added or removed row, or -1 when nothing changed. */
const firstChangedRow = (lines: readonly DiffDisplayLine[]): number =>
  lines.findIndex((line) => line.kind === 'added' || line.kind === 'removed');

interface DiffViewProps {
  readonly lines: readonly DiffDisplayLine[];
  /** Maximum total rendered diff rows before truncating; 0 = no truncation. */
  readonly maxDisplayLines: number;
  readonly width: number;
}

/** The rows of a wrapped diff that fit. */
export function DiffView({
  lines,
  maxDisplayLines,
  width: columns,
}: DiffViewProps): React.JSX.Element {
  const width = clampModalWidth(columns);
  const visible = boundedScrollableLines({
    lines: Chunk.fromArrayUnsafe(lines),
    maxDisplayLines,
    // A compact preview opens on the first change.
    scrollOffset:
      maxDisplayLines > 0 && maxDisplayLines <= COMPACT_SCROLLABLE_CONTENT_ROWS
        ? Math.max(0, firstChangedRow(lines))
        : 0,
    width,
  });
  return (
    <Box flexDirection="column">
      {visible.map((line, li) => (
        <DiffLine key={li} line={line} width={width} />
      ))}
    </Box>
  );
}

interface DiffLineStyle {
  readonly backgroundColor: string;
  readonly color: string;
}

// Light-background diff band colors: green for additions, rose for removals.
// Both pairs pass WCAG AA contrast at typical terminal font weights (added
// 11.67:1 / APCA Lc 90.2, removed 11.13:1 / Lc 82.8).
//
// On 16-color terminals chalk downsamples both backgrounds to brightWhite and
// both foregrounds to black, so the two bands become visually identical. The
// `+`/`-` marker kept in `line.text` still distinguishes them, so this degrades
// rather than breaks; gating the bands on truecolor support would add a code
// path for a case that already reads correctly.
//
// Full-width bands for changed lines: light backgrounds plus explicit
// foreground colors so text stays readable on both light and dark terminals.
// Context lines stay un-banded and dim.
const DIFF_LINE_STYLE: Partial<Record<DiffDisplayLine['kind'], DiffLineStyle>> =
  {
    added: { backgroundColor: '#dff4e8', color: '#16351f' },
    removed: { backgroundColor: '#f7d9dc', color: '#4a171b' },
  };

function DiffLine({
  line,
  width,
}: {
  readonly line: DiffDisplayLine;
  readonly width: number;
}): React.JSX.Element {
  const style = DIFF_LINE_STYLE[line.kind];
  if (style) {
    return (
      <Box width={width} backgroundColor={style.backgroundColor}>
        <Text color={style.color}>{line.text || ' '}</Text>
      </Box>
    );
  }
  return <Text dimColor>{line.text || ' '}</Text>;
}
