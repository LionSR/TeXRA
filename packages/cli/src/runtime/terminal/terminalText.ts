import { stripVTControlCharacters } from 'node:util';

import { collapseWhitespace } from '@texra-ai/worldline/schemas';
import { normalizeLineEndings } from '@texra/shared/utils/lineEndings';
import cliTruncate from 'cli-truncate';
import sliceAnsi from 'slice-ansi';

// LF stays a line break. A tab is expanded in output and kept in approvals.
// eslint-disable-next-line no-control-regex -- C0 and C1 control characters
const TERMINAL_CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

/** Remove terminal control sequences while preserving printable text and line breaks. */
export function safeTerminalText(text: string): string {
  return normalizeLineEndings(stripVTControlCharacters(text))
    .replaceAll('\t', '  ')
    .replaceAll(TERMINAL_CONTROLS, '');
}

/**
 * `text` with each control character written out (`\x1b`), line breaks
 * kept. For what a person is asked to approve: removing a control sequence
 * would hide the text inside it (an OSC sequence holds any), and printing it
 * lets it erase the line.
 */
export function visibleControlText(text: string): string {
  return normalizeLineEndings(text).replaceAll(
    TERMINAL_CONTROLS,
    (char) => `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`,
  );
}

function normalizeColumns(width: number): number {
  if (!Number.isFinite(width)) {
    throw new TypeError('Terminal width must be finite.');
  }
  return Math.max(0, Math.floor(width));
}

/** Hard-clip to `width` display columns with no ellipsis. */
export function clipToWidth(text: string, width: number): string {
  return sliceAnsi(text, 0, normalizeColumns(width));
}

/** Collapse whitespace, then truncate to `maxColumns` display columns,
 *  ending with `…` when cut. */
export function truncateSummaryToWidth(
  text: string,
  maxColumns: number,
): string {
  return cliTruncate(collapseWhitespace(text), normalizeColumns(maxColumns));
}

/**
 * Widest-first layout cascade: the first candidate whose measured width fits
 * `maxColumns` wins, `fallback` when none does. `false`/`undefined` entries are
 * inapplicable layouts left in place, so a candidate list still reads top to
 * bottom as "this layout, else this one".
 */
export function firstFittingCandidate<T>({
  candidates,
  fallback,
  maxColumns,
  measure,
}: {
  readonly candidates: readonly (T | false | undefined)[];
  readonly fallback: T;
  readonly maxColumns: number;
  readonly measure: (candidate: T) => number;
}): T {
  for (const candidate of candidates) {
    if (candidate === false || candidate === undefined) continue;
    if (measure(candidate) <= maxColumns) {
      return candidate;
    }
  }
  return fallback;
}
