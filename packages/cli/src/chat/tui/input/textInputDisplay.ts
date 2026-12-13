import stringWidth from 'string-width';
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
  let start = text.length;
  while (start > 0) {
    const point = graphemeAt(start - 1);
    if (point === undefined) break;
    if (stringWidth(text.slice(point.start)) > budget) break;
    start = point.start;
  }
  return { text: `…${text.slice(start)}`, removedPrefixCodeUnits: start };
}

/** True when the soft-break last row already fills `columns`, so an
 *  end-of-value caret wraps onto its own visual line. Shared by the height
 *  estimator and the display window so the two cannot disagree. */
function lastDisplayRowIsFull(
  value: string,
  rows: readonly TextInputDisplayRow[],
  columns: number,
): boolean {
  const last = rows.at(-1);
  return (
    last !== undefined &&
    stringWidth(textInputDisplayRowValue(value, last)) >= columns
  );
}

/** Rows the input will occupy at `width`, using the same soft-break algorithm
 *  as {@link textInputDisplayWindow}. When the last row is exactly full, the
 *  end-of-value caret wraps to its own row. */
function textInputDisplayRowCount(value: string, width: number): number {
  const columns = Math.max(1, width);
  const rows = textInputDisplayRows(value, columns);
  return rows.length + (lastDisplayRowIsFull(value, rows, columns) ? 1 : 0);
}

/**
 * The rows a height-capped text input (the InputBar) takes: the rows its
 * value needs, with the end-of-value caret wrap, up to `maxRows`. The
 * result is both the Box's height and the `maxDisplayRows` the input's
 * {@link textInputDisplayWindow} windows into, which is how the window
 * knows to give the caret one of those rows rather than paint `maxRows`
 * full content rows and clip the wrap under `overflowY="hidden"`.
 */
export function textInputCappedRowCount(
  value: string,
  width: number,
  maxRows: number,
): number {
  return Math.min(Math.max(1, maxRows), textInputDisplayRowCount(value, width));
}

export function textInputDisplayWindow({
  cursor,
  maxDisplayRows,
  value,
  width,
}: {
  readonly cursor: number;
  readonly maxDisplayRows?: number;
  readonly value: string;
  readonly width?: number;
}): TextInputDisplayWindow {
  if (maxDisplayRows === undefined || width === undefined) {
    return { value, cursor: clampCursor(cursor, value.length) };
  }
  const rowCount = Math.max(1, maxDisplayRows);
  // A one-row window has no second row for the caret past a full row, so it
  // keeps the last column for it.
  const columnCount = Math.max(1, rowCount === 1 ? width - 1 : width);

  const sourceCursor = clampCursor(cursor, value.length);
  const rows = textInputDisplayRows(value, columnCount);
  const cursorRowIndex = cursorDisplayRowIndex(rows, sourceCursor);
  // Height-capped callers must leave room for the EOF caret wrap on a full last row.
  const caretNeedsExtraRow =
    sourceCursor >= value.length &&
    lastDisplayRowIsFull(value, rows, columnCount);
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
