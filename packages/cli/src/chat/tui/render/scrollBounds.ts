import { Chunk, Number as Num } from 'effect';
import stringWidth from 'string-width';
import { clipToWidth } from '@cli/runtime/terminal/terminalText';
import {
  hiddenRowsText,
  moreRowsText,
  previousRowsText,
  scrollStatusText,
} from '@cli/tui/overflowText';

/**
 * Below this many content rows, a scrollable region degrades to a single
 * status/overflow row instead of scrolling (a compact layout). The single
 * threshold every scroll-bounds function applies: the modal text body and the
 * approval diff share this one concept.
 */
export const COMPACT_SCROLLABLE_CONTENT_ROWS = 3;

/**
 * How many lines a scrolled card body shows in `rows`: `spaciousRows` are
 * the rows its spacious layout draws besides its lines (blank margins, a
 * hint row), `compactRows` its compact layout's. Spacious while that leaves
 * more than the compact threshold, else one to three lines.
 */
export function scrolledBodyLines({
  compactRows,
  rows,
  spaciousRows,
}: {
  readonly compactRows: number;
  readonly rows: number;
  readonly spaciousRows: number;
}): number {
  const spacious = rows - spaciousRows;
  if (spacious > COMPACT_SCROLLABLE_CONTENT_ROWS) return spacious;
  return Num.clamp(rows - compactRows, {
    minimum: 1,
    maximum: COMPACT_SCROLLABLE_CONTENT_ROWS,
  });
}

interface OverflowLine {
  readonly kind: 'overflow';
  readonly text: string;
}

/** A styled content line or a marker for rows outside the window. */
export type ScrollableDisplayLine<K extends string> =
  | { readonly kind: K; readonly text: string }
  | OverflowLine;

/** At the bottom, one row reports how much came before the visible
 * content. A one-row pane shares that row with the content itself. */
export function compactAwareMaxScrollOffset({
  maxDisplayLines,
  totalLines,
}: {
  readonly maxDisplayLines: number;
  readonly totalLines: number;
}): number {
  if (maxDisplayLines <= 0 || totalLines <= maxDisplayLines) return 0;
  return totalLines - Math.max(1, maxDisplayLines - 1);
}

/** Rows advanced by PgUp/PgDn, leaving a row of context where space allows. */
export function scrollPageRows({
  maxDisplayLines,
}: {
  readonly maxDisplayLines: number;
}): number {
  return maxDisplayLines <= COMPACT_SCROLLABLE_CONTENT_ROWS
    ? Math.max(1, maxDisplayLines - 1)
    : Math.max(1, maxDisplayLines - 2);
}

function compactHiddenLineText({
  firstLine,
  hiddenNoun,
  hiddenLines,
  width,
}: {
  readonly firstLine: string;
  readonly hiddenNoun: string | undefined;
  readonly hiddenLines: number;
  readonly width: number;
}): string {
  const hiddenText = hiddenRowsText(hiddenLines, hiddenNoun);
  const suffix = ` ${hiddenText}`;
  const prefixWidth = width - stringWidth(suffix);
  if (prefixWidth <= 0) return clipToWidth(hiddenText, width);

  const prefix = clipToWidth(firstLine, prefixWidth).trimEnd();
  if (prefix.length === 0) return clipToWidth(hiddenText, width);

  return `${prefix}${suffix}`;
}

/**
 * Bounds pre-wrapped display lines to `maxDisplayLines`, replacing hidden
 * spans with overflow marker rows fitted to `width`. Compact layouts reserve
 * the last row for a combined scroll-status marker; a single-row budget
 * collapses to one "first line ... N {hiddenNoun} hidden" row.
 */
export function boundedScrollableLines<
  T extends string | { readonly text: string },
>({
  hiddenNoun,
  lines,
  maxDisplayLines,
  scrollOffset = 0,
  width,
}: {
  /** Qualifies what is hidden in single-row markers (e.g. `prompt rows`). */
  readonly hiddenNoun?: string;
  readonly lines: Chunk.Chunk<T>;
  readonly maxDisplayLines: number;
  readonly scrollOffset?: number;
  readonly width: number;
}): readonly (T | OverflowLine)[] {
  if (maxDisplayLines <= 0 || lines.length <= maxDisplayLines) {
    return Chunk.toReadonlyArray(lines);
  }

  const maxOffset = compactAwareMaxScrollOffset({
    maxDisplayLines,
    totalLines: lines.length,
  });

  const offset = Num.clamp(scrollOffset, { minimum: 0, maximum: maxOffset });
  const windowLines = (count: number) =>
    Chunk.toReadonlyArray(Chunk.take(Chunk.drop(lines, offset), count));
  if (maxDisplayLines <= COMPACT_SCROLLABLE_CONTENT_ROWS) {
    if (maxDisplayLines === 1) {
      const first = Chunk.getUnsafe(lines, offset);
      return [
        {
          kind: 'overflow',
          text: compactHiddenLineText({
            firstLine: typeof first === 'string' ? first : first.text,
            hiddenNoun,
            hiddenLines: lines.length - 1,
            width,
          }),
        },
      ];
    }

    const visible = windowLines(maxDisplayLines - 1);
    const hiddenAfter = lines.length - offset - visible.length;
    return [
      ...visible,
      {
        kind: 'overflow',
        text: clipToWidth(scrollStatusText(offset, hiddenAfter), width),
      },
    ];
  }

  // The leading marker costs a row only after scrolling. Reserve a
  // trailing marker only if the remaining content does not fit.
  const available = maxDisplayLines - (offset > 0 ? 1 : 0);
  const end = offset + available;
  const visible = windowLines(end < lines.length ? available - 1 : available);
  const hiddenAfter = lines.length - offset - visible.length;
  const marker = (text: string): OverflowLine => ({
    kind: 'overflow',
    text: clipToWidth(text, width),
  });

  return [
    ...(offset > 0 ? [marker(previousRowsText(offset))] : []),
    ...visible,
    ...(hiddenAfter > 0 ? [marker(moreRowsText(hiddenAfter))] : []),
  ];
}
