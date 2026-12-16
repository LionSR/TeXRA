// Third-party imports
import stringWidth from 'string-width';

// Local imports - terminal input
import {
  ANSI_C1_CSI_START,
  ANSI_ESCAPE_START,
} from '@cli/runtime/terminal/ansiEscapes';
import { clampCursor, graphemesOf } from './textInputEditing';

interface TextInputDisplayWindow {
  readonly value: string;
  readonly cursor: number;
}

interface TextInputDisplayRow {
  readonly start: number;
  readonly end: number;
  readonly breakKind: 'soft' | 'hard' | 'end';
}

interface LeadingEllipsisDisplay {
  readonly text: string;
  readonly removedPrefixCodeUnits: number;
}

function isSoftBreakChar(char: string): boolean {
  return !char.includes('\n') && /^\s/u.test(char);
}

function shouldWrapAtPreviousSoftBreak(
  width: number,
  column: number,
  lastSoftBreakColumn: number | undefined,
): boolean {
  if (lastSoftBreakColumn === undefined) return false;
  return column - lastSoftBreakColumn <= Math.max(8, Math.floor(width / 4));
}

function softBreakRunEnd(
  value: string,
  graphemeAt: ReturnType<typeof graphemesOf>,
  start: number,
): number {
  let index = start;
  while (index < value.length) {
    const point = graphemeAt(index);
    if (point === undefined || !isSoftBreakChar(point.text)) break;
    index = point.end;
  }
  return index;
}

function appendSoftDisplayRow(
  rows: TextInputDisplayRow[],
  value: string,
  start: number,
  end: number,
): void {
  if (value.slice(start, end).trimEnd().length === 0) return;
  rows.push({ start, end, breakKind: 'soft' });
}

function textInputDisplayRows(
  value: string,
  width: number,
): TextInputDisplayRow[] {
  const rows: TextInputDisplayRow[] = [];
  const graphemeAt = graphemesOf(value);
  let rowStart = 0;
  let column = 0;
  let lastSoftBreakIndex: number | undefined;
  let lastSoftBreakColumn: number | undefined;

  let index = 0;
  while (index < value.length) {
    const point = graphemeAt(index);
    if (point === undefined) break;

    if (point.text.endsWith('\n')) {
      // The row ends at the newline itself: a CR before it stays in the row,
      // so the line-end cursor (the newline's offset) is inside it.
      rows.push({ start: rowStart, end: point.end - 1, breakKind: 'hard' });
      rowStart = point.end;
      index = point.end;
      column = 0;
      lastSoftBreakIndex = undefined;
      lastSoftBreakColumn = undefined;
      continue;
    }

    const charWidth = stringWidth(point.text);
    if (column + charWidth > width && column > 0) {
      let wrapIndex = index;
      if (isSoftBreakChar(point.text)) {
        wrapIndex = softBreakRunEnd(value, graphemeAt, index);
      } else if (
        lastSoftBreakIndex !== undefined &&
        lastSoftBreakIndex > rowStart &&
        shouldWrapAtPreviousSoftBreak(width, column, lastSoftBreakColumn)
      ) {
        wrapIndex = lastSoftBreakIndex;
      }
      appendSoftDisplayRow(rows, value, rowStart, wrapIndex);
      rowStart = wrapIndex;
      index = wrapIndex;
      column = 0;
      lastSoftBreakIndex = undefined;
      lastSoftBreakColumn = undefined;
      continue;
    }

    column += charWidth;
    if (isSoftBreakChar(point.text)) {
      lastSoftBreakIndex = point.end;
      lastSoftBreakColumn = column;
    }
    index = point.end;
  }

  if (rowStart < value.length || rows.at(-1)?.breakKind !== 'soft') {
    rows.push({ start: rowStart, end: value.length, breakKind: 'end' });
  }
  return rows;
}

function textInputDisplayRowValue(
  value: string,
  row: TextInputDisplayRow,
): string {
  const text = value.slice(row.start, row.end);
  return row.breakKind === 'soft' ? text.trimEnd() : text;
}

function cursorDisplayRowIndex(
  rows: readonly TextInputDisplayRow[],
  cursor: number,
): number {
  const rowIndex = rows.findIndex((row, index) => {
    if (cursor < row.start || cursor > row.end) return false;
    if (cursor === row.end && row.breakKind === 'soft') {
      return index === rows.length - 1;
    }
    return true;
  });
  return rowIndex < 0 ? Math.max(0, rows.length - 1) : rowIndex;
}

function leadingEllipsisDisplay(
  text: string,
  width: number,
): LeadingEllipsisDisplay {
  if (width <= 1) {
    return { text: '…', removedPrefixCodeUnits: text.length };
  }
  if (stringWidth(text) < width) {
    return { text: `…${text}`, removedPrefixCodeUnits: 0 };
  }

  const budget = width - stringWidth('…');
  const graphemeAt = graphemesOf(text);
  // The row already fits. Usually dropping its first grapheme makes room
  // for the ellipsis. Keep measuring from the end for terminal escapes,
  // since cutting an escape sequence can make a shorter suffix wider.
  const first = graphemeAt(0);
  if (
    first &&
    !text.includes(ANSI_ESCAPE_START) &&
    !text.includes(ANSI_C1_CSI_START)
  ) {
    const suffix = text.slice(first.end);
    if (stringWidth(suffix) <= budget)
      return { text: `…${suffix}`, removedPrefixCodeUnits: first.end };
  }
  let start = text.length;
  while (start > 0) {
    const point = graphemeAt(start - 1);
    if (point === undefined) break;
    if (stringWidth(text.slice(point.start)) > budget) break;
    start = point.start;
  }
  return { text: `…${text.slice(start)}`, removedPrefixCodeUnits: start };
}

/** Wrap the draft once. Height and the caret window use these same rows,
 * even when a full final line wraps the end-of-draft caret onto its own row. */
export function textInputLayout(value: string, width: number, maxRows: number) {
  // A single-row prompt always reserves a column for the caret.
  const columns = Math.max(1, maxRows === 1 ? width - 1 : width);
  const rows = textInputDisplayRows(value, columns);
  const last = rows.at(-1);
  const full =
    last !== undefined &&
    stringWidth(textInputDisplayRowValue(value, last)) >= columns;
  return {
    rows,
    columns,
    full,
    height: Math.min(maxRows, rows.length + Number(full)),
  };
}

export function textInputDisplayWindow(
  value: string,
  cursor: number,
  layout?: ReturnType<typeof textInputLayout>,
): TextInputDisplayWindow {
  const sourceCursor = clampCursor(cursor, value.length);
  if (!layout) return { value, cursor: sourceCursor };
  const { rows, columns: columnCount, height: rowCount, full } = layout;
  const cursorRowIndex =
    sourceCursor === value.length
      ? rows.length - 1
      : cursorDisplayRowIndex(rows, sourceCursor);
  const caretNeedsExtraRow = sourceCursor === value.length && full;
  const contentRowBudget =
    caretNeedsExtraRow && rows.length >= rowCount
      ? Math.max(1, rowCount - 1)
      : rowCount;
  let startRow = 0;
  let endRow = rows.length;
  if (rows.length > contentRowBudget) {
    const keepRowsAfterCursor = Math.min(
      rows.length - cursorRowIndex - 1,
      Math.floor(contentRowBudget / 4),
    );
    endRow = Math.min(rows.length, cursorRowIndex + keepRowsAfterCursor + 1);
    startRow = Math.max(0, endRow - contentRowBudget);
  }
  const visibleRows = rows.slice(startRow, endRow);
  const rowTexts = visibleRows.map((row) =>
    textInputDisplayRowValue(value, row),
  );
  const displayCursorRow = Math.max(0, cursorRowIndex - startRow);
  const cursorRowTextLength = rowTexts[displayCursorRow]?.length ?? 0;
  let firstRowEllipsisRemovedPrefixCodeUnits = 0;
  if (startRow > 0) {
    const firstRow = leadingEllipsisDisplay(rowTexts[0] ?? '', columnCount);
    firstRowEllipsisRemovedPrefixCodeUnits = firstRow.removedPrefixCodeUnits;
    rowTexts[0] = firstRow.text;
  }
  const displayValue = rowTexts.join('\n');
  const cursorRow = visibleRows[displayCursorRow] ?? visibleRows.at(-1);
  const cursorColumn =
    cursorRow === undefined
      ? 0
      : clampCursor(sourceCursor - cursorRow.start, cursorRowTextLength);
  let ellipsisCursorColumn = cursorColumn;
  if (startRow > 0 && displayCursorRow === 0) {
    ellipsisCursorColumn =
      firstRowEllipsisRemovedPrefixCodeUnits > 0
        ? Math.max(1, cursorColumn - firstRowEllipsisRemovedPrefixCodeUnits + 1)
        : cursorColumn + 1;
  }
  const cursorPrefixLength = rowTexts
    .slice(0, displayCursorRow)
    .reduce((sum, row) => sum + row.length + 1, 0);

  return {
    value: displayValue,
    cursor: clampCursor(
      cursorPrefixLength + ellipsisCursorColumn,
      displayValue.length,
    ),
  };
}
