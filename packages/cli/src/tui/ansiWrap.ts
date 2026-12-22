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

function splitRawAtVisiblePrefix(
  line: string,
  visiblePrefixLength: number,
): { prefix: string; rest: string } {
  let visible = 0;
  let index = 0;
  while (index < line.length && visible < visiblePrefixLength) {
    if (isAnsiControlStart(line[index])) {
      index = ansiEscapeEnd(line, index);
    } else {
      visible += 1;
      index += 1;
    }
  }
  while (isAnsiControlStart(line[index])) {
    index = ansiEscapeEnd(line, index);
  }
  return {
    prefix: line.slice(0, index),
    rest: line.slice(index),
  };
}

function markdownContinuationPrefix(line: string):
  | {
      firstPrefix: string;
      continuationPrefix: string;
      content: string;
      width: number;
    }
  | undefined {
  const plain = stripVTControlCharacters(line);
  const [, quote, marker] = plain.match(LIST_LINE) ?? [];
  if (quote !== undefined && marker !== undefined) {
    const first = splitRawAtVisiblePrefix(line, quote.length + marker.length);
    const quotePrefix =
      quote.length > 0
        ? splitRawAtVisiblePrefix(line, quote.length).prefix
        : '';
    return {
      firstPrefix: first.prefix,
      continuationPrefix: `${quotePrefix}${' '.repeat(marker.length)}`,
      content: first.rest,
      width: quote.length + marker.length,
    };
  }

  const quotePrefix = plain.match(QUOTE_LINE)?.[1];
  if (quotePrefix !== undefined) {
    const prefixWidth = quotePrefix.length;
    const first = splitRawAtVisiblePrefix(line, prefixWidth);
    return {
      firstPrefix: first.prefix,
      continuationPrefix: first.prefix,
      content: first.rest,
      width: prefixWidth,
    };
  }

  return undefined;
}

function wrapMarkdownPrefixedLine(line: string, columns: number): string {
  const prefix = markdownContinuationPrefix(line);
  if (!prefix) return wrapLine(line, columns);
  const contentWidth = Math.max(MIN_WRAP_WIDTH, columns - prefix.width);
  const wrapped = wrapLine(prefix.content, contentWidth).split('\n');
  return wrapped
    .map((part, index) =>
      index === 0
        ? `${prefix.firstPrefix}${part}`
        : `${prefix.continuationPrefix}${part}`,
    )
    .join('\n');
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
