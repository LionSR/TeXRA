// Third-party imports
import { Number as Num } from 'effect';
import stringWidth from 'string-width';

// Local imports - terminal input
import {
  ANSI_C1_CSI_START,
  ANSI_ESCAPE_START,
} from '@cli/runtime/terminal/ansiEscapes';
import { graphemesOf } from './textInputEditing';

interface TextInputDisplayWindow {
  readonly value: string;
  readonly cursor: number;
}

interface TextInputDisplayRow {
  readonly start: number;
  readonly end: number;
  /** The row wrapped here; the text has no line break. */
  readonly soft: boolean;
}

function isSoftBreakChar(char: string): boolean {
  return !char.includes('\n') && /^\s/u.test(char);
}

function textInputDisplayRows(
  value: string,
  width: number,
): TextInputDisplayRow[] {
  const rows: TextInputDisplayRow[] = [];
  const graphemeAt = graphemesOf(value);
  let rowStart = 0;
  let column = 0;
  /** The end of the row's last space, and the column after it. */
  let softBreak:
    | { readonly index: number; readonly column: number }
    | undefined;

  let index = 0;
  const startRow = (start: number): void => {
    rowStart = start;
    index = start;
    column = 0;
    softBreak = undefined;
  };
  while (index < value.length) {
    const point = graphemeAt(index);
    if (point === undefined) break;

    if (point.text.endsWith('\n')) {
      // The row ends at the newline itself: a CR before it stays in the row,
      // so the line-end cursor (the newline's offset) is inside it.
      rows.push({ start: rowStart, end: point.end - 1, soft: false });
      startRow(point.end);
      continue;
    }

    const charWidth = stringWidth(point.text);
    if (column + charWidth > width && column > 0) {
      let wrapIndex = index;
      if (isSoftBreakChar(point.text)) {
        let space: typeof point | undefined = point;
        while (space && isSoftBreakChar(space.text)) {
          wrapIndex = space.end;
          space = graphemeAt(wrapIndex);
        }
      } else if (
        softBreak &&
        column - softBreak.column <= Math.max(8, Math.floor(width / 4))
      ) {
        wrapIndex = softBreak.index;
      }
      if (value.slice(rowStart, wrapIndex).trim().length > 0)
        rows.push({ start: rowStart, end: wrapIndex, soft: true });
      startRow(wrapIndex);
      continue;
    }

    column += charWidth;
    if (isSoftBreakChar(point.text)) {
      softBreak = { index: point.end, column };
    }
    index = point.end;
  }

  if (rowStart < value.length || !rows.at(-1)?.soft) {
    rows.push({ start: rowStart, end: value.length, soft: false });
  }
  return rows;
}

function textInputDisplayRowValue(
  value: string,
  row: TextInputDisplayRow,
): string {
  const text = value.slice(row.start, row.end);
  return row.soft ? text.trimEnd() : text;
}

/** The row a cursor inside the draft is on: at a soft break, the next one. */
function cursorDisplayRowIndex(
  rows: readonly TextInputDisplayRow[],
  cursor: number,
): number {
  const index = rows.findIndex(
    ({ start, end, soft }, row) =>
      cursor >= start &&
      (cursor < end || (cursor === end && (!soft || row === rows.length - 1))),
  );
  return index < 0 ? rows.length - 1 : index;
}

/** `text` behind an ellipsis, and how many code units it lost to fit. */
function leadingEllipsisDisplay(
  text: string,
  width: number,
): { readonly text: string; readonly removed: number } {
  if (width <= 1) return { text: '…', removed: text.length };
  if (stringWidth(text) < width) return { text: `…${text}`, removed: 0 };

  const graphemeAt = graphemesOf(text);
  const fits = (start: number) => stringWidth(text.slice(start)) < width;
  // The row already fits. Usually dropping its first grapheme makes room
  // for the ellipsis. Keep measuring from the end for terminal escapes,
  // since cutting an escape sequence can make a shorter suffix wider.
  const first = graphemeAt(0);
  let start = text.length;
  if (
    first &&
    !text.includes(ANSI_ESCAPE_START) &&
    !text.includes(ANSI_C1_CSI_START) &&
    fits(first.end)
  ) {
    start = first.end;
  } else {
    let point = graphemeAt(start - 1);
    while (point && fits(point.start)) {
      start = point.start;
      point = graphemeAt(start - 1);
    }
  }
  return { text: `…${text.slice(start)}`, removed: start };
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
  layout: ReturnType<typeof textInputLayout> | undefined,
): TextInputDisplayWindow {
  if (!layout) return { value, cursor };
  const { rows, columns, height, full } = layout;
  const atEnd = cursor === value.length;
  const cursorRow = atEnd
    ? rows.length - 1
    : cursorDisplayRowIndex(rows, cursor);
  // Behind a full last row, the end-of-draft caret takes a row of its own.
  const contentRows =
    atEnd && full && rows.length >= height ? Math.max(1, height - 1) : height;
  let startRow = 0;
  let endRow = rows.length;
  if (rows.length > contentRows) {
    endRow = Math.min(rows.length, cursorRow + Math.floor(contentRows / 4) + 1);
    startRow = Math.max(0, endRow - contentRows);
  }
  const texts = rows
    .slice(startRow, endRow)
    .map((row) => textInputDisplayRowValue(value, row));
  const before = texts.slice(0, cursorRow - startRow);
  let column = Num.clamp(cursor - (rows[cursorRow]?.start ?? 0), {
    minimum: 0,
    maximum: texts[before.length]?.length ?? 0,
  });
  if (startRow > 0) {
    const first = leadingEllipsisDisplay(texts[0] ?? '', columns);
    texts[0] = first.text;
    // The ellipsis stands where the prefix it replaced was, so a caret on
    // that prefix sits on the ellipsis.
    if (before.length === 0) column = Math.max(0, column - first.removed + 1);
    else before[0] = first.text;
  }
  return {
    value: texts.join('\n'),
    cursor: before.reduce((sum, row) => sum + row.length + 1, column),
  };
}
