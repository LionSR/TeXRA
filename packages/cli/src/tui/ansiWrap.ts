import { stripVTControlCharacters } from 'node:util';

import wrapAnsi from 'wrap-ansi';

import {
  ANSI_C1_CSI_START,
  ANSI_ESCAPE_START,
  ansiEscapeEnd,
} from '@cli/runtime/terminal/ansiEscapes';
import { LIST_BULLET, QUOTE_BAR, STATUS_DOT } from '@cli/tui/ui/glyphs';

const MIN_WRAP_WIDTH = 1;

// The list and quote prefixes the Markdown renderer (`ansiMarkdown`) emits,
// built from the same glyphs so a marker change cannot break continuation
// indents. Neither glyph is a regex metacharacter.
const LIST_LINE = new RegExp(
  String.raw`^((?:${QUOTE_BAR})*)( {2,}(?:${LIST_BULLET}|\d+[.)]) )`,
);
const QUOTE_LINE = new RegExp(`^((?:${QUOTE_BAR})+)`);

function isAnsiControlStart(char: string | undefined): boolean {
  return char === ANSI_ESCAPE_START || char === ANSI_C1_CSI_START;
}

/** Where the first `visible` characters of `line` end, with the style
 *  sequences that directly follow them. */
function visiblePrefixEnd(line: string, visible: number): number {
  let index = 0;
  let seen = 0;
  while (index < line.length) {
    if (isAnsiControlStart(line[index])) {
      index = ansiEscapeEnd(line, index);
    } else if (seen < visible) {
      seen += 1;
      index += 1;
    } else break;
  }
  return index;
}

function wrapMarkdownPrefixedLine(line: string, columns: number): string {
  const plain = stripVTControlCharacters(line);
  const [, quote, marker = ''] =
    plain.match(LIST_LINE) ?? plain.match(QUOTE_LINE) ?? [];
  if (quote === undefined) return wrapLine(line, columns);
  const width = quote.length + marker.length;
  const end = visiblePrefixEnd(line, width);
  const gutter = quote && line.slice(0, visiblePrefixEnd(line, quote.length));
  const rows = wrapLine(
    line.slice(end),
    Math.max(MIN_WRAP_WIDTH, columns - width),
  );
  return (
    line.slice(0, end) +
    rows.replaceAll('\n', `\n${gutter}${' '.repeat(marker.length)}`)
  );
}

function wrapLine(line: string, columns: number): string {
  // Within a single word of ASCII, unified ideographs, ideographic
  // punctuation and fullwidth ASCII, each code point is one whole glyph.
  if (
    line.length > columns / 2 &&
    !/[^!-~\p{Unified_Ideograph}、。\uFF01-\uFF5E]/u.test(line)
  ) {
    const rows: string[] = [];
    let row = '';
    let used = 0;
    for (const glyph of line) {
      const size = glyph.charCodeAt(0) < 128 ? 1 : 2;
      if (used > 0 && used + size > columns) {
        rows.push(row);
        row = '';
        used = 0;
      }
      row += glyph;
      used += size;
    }
    rows.push(row);
    return rows.join('\n');
  }
  return wrapAnsi(line, columns, {
    hard: true,
    trim: false,
  });
}

/** Visual rows `text` occupies once wrapped to `width`, as Ink wraps it. */
export function wrappedRowCount(text: string, width: number): number {
  return wrapAnsiToWidth(text, width).split('\n').length;
}

// Even counting the bytes of a style escape as columns, a short
// styled line often fits. The Markdown and tool markers take one each.
const NON_NARROW = new RegExp(
  `[^ -~${ANSI_ESCAPE_START}${LIST_BULLET}${QUOTE_BAR}${STATUS_DOT}]`,
);

/** Whether the wrapper would leave a line unchanged. Normalized text
 *  without controls takes at most two columns per UTF-16 code unit. */
export function fitsTerminalLine(line: string, columns: number): boolean {
  if (line.length > columns) return false;
  return (
    !NON_NARROW.test(line) ||
    (line.length * 2 <= columns &&
      !/\p{Control}/u.test(line) &&
      line.normalize() === line)
  );
}

export function wrapAnsiToWidth(
  text: string,
  width: number,
  preserveMarkdownPrefix = false,
): string {
  if (!Number.isFinite(width)) return text;
  const columns = Math.max(MIN_WRAP_WIDTH, Math.floor(width));

  const wrap = (line: string) => {
    if (fitsTerminalLine(line, columns)) return line;
    return preserveMarkdownPrefix
      ? wrapMarkdownPrefixedLine(line, columns)
      : wrapLine(line, columns);
  };
  return text.includes('\n')
    ? text.split('\n').map(wrap).join('\n')
    : wrap(text);
}
