// Third-party imports
import { Schema, SchemaGetter } from 'effect';
import { OneBasedLineSchema } from '@shared/schemas';
import { formatResultCount } from '@utils/text/stringUtils';
import { optionalInput } from './core/inputSchema';
import { executed } from './core/result';

const LineRangeObjectSchema = Schema.Struct({
  start: OneBasedLineSchema.annotate({
    description: 'First line, 1-indexed.',
  }),
  end: optionalInput(
    OneBasedLineSchema,
    'Last line, inclusive and 1-indexed; the end of the file when omitted.',
  ),
}).check(
  Schema.makeFilter(
    (value) =>
      value.end == null ||
      value.end >= value.start || {
        path: ['end'],
        issue: 'the range end must be greater than or equal to its start',
      },
  ),
);

/**
 * The line range a file-viewing tool takes (`read_file`'s `range`, the
 * executions tool's `view_range`): `{start, end}`, or the `[start, end]`
 * array models also send, decoded to the same object.
 */
export const LineRangeSchema = Schema.Union([
  LineRangeObjectSchema,
  Schema.Tuple([
    OneBasedLineSchema,
    Schema.optionalKey(Schema.NullOr(OneBasedLineSchema)),
  ]).pipe(
    Schema.decodeTo(LineRangeObjectSchema, {
      decode: SchemaGetter.transform(([start, end]) => ({ start, end })),
      encode: SchemaGetter.transform(({ start, end }) => [start, end]),
    }),
  ),
]);

/** A decoded {@link LineRangeSchema}: 1-based, `end` inclusive. */
export type LineRange = typeof LineRangeSchema.Type;

/** Maximum lines returned in a single file view before truncation. */
const READ_FILE_MAX_LINES = 2000;

// ============================================================================
// Shared file-view formatting
// ============================================================================

interface FileViewOptions {
  /** Display path used in the summary (e.g., "src/foo.ts" or "/memories/notes.md"). */
  path: string;
  /** All lines of the file. */
  lines: string[];
  /**
   * The requested lines; the full file when omitted. An end past the file
   * is clamped to it, and the summary says so.
   */
  range?: LineRange | null;
  /** Max visible lines before truncation. Defaults to READ_FILE_MAX_LINES (2000). */
  maxLines?: number;
}

/**
 * Shared pipeline for displaying file content with line numbers, truncation,
 * and a standardised "Read …" summary: read_file's, and the executions
 * tool's file reads.
 */
export function formatFileView({
  path: filePath,
  lines,
  range,
  maxLines = READ_FILE_MAX_LINES,
}: FileViewOptions) {
  const totalLines = lines.length;
  const rangeProvided = range != null;
  const startLine = range?.start ?? 1;
  const endLine = Math.min(range?.end ?? totalLines, totalLines);
  // Lines in the requested range, clamped to the file bounds and floored at
  // zero so an empty (start > end) range never reports negative lines.
  const rangeSize = Math.max(endLine - startLine + 1, 0);
  const truncated = rangeSize > maxLines;
  const visibleEndLine = Math.min(endLine, startLine + maxLines - 1);
  const visibleLines = lines.slice(startLine - 1, Math.max(visibleEndLine, 0));
  const visibleCount = visibleLines.length;

  // -- output ---------------------------------------------------------------
  const segments: string[] = [];
  if (visibleCount > 0) {
    segments.push(
      visibleLines
        .map(
          (line, index) => `${String(startLine + index).padStart(6)}\t${line}`,
        )
        .join('\n'),
    );
  }
  if (truncated) {
    segments.push(
      `...(truncated, ${formatResultCount(rangeSize - maxLines, 'more line')})`,
    );
  }

  // -- summary --------------------------------------------------------------
  let summary: string;

  if (visibleCount === 0) {
    const reason =
      totalLines === 0 ? 'file is empty' : 'no lines in requested range';
    summary = `Read ${filePath} (${reason})`;
  } else {
    const lastVisibleLine = startLine + visibleCount - 1;
    const isFullRead =
      !rangeProvided &&
      !truncated &&
      startLine === 1 &&
      lastVisibleLine === totalLines;

    if (isFullRead) {
      summary = `Read ${filePath}`;
    } else {
      const rangeLabel =
        startLine === lastVisibleLine
          ? `line ${startLine}`
          : `lines ${startLine}-${lastVisibleLine}`;
      summary = `Read ${rangeLabel} of ${filePath}`;
    }
  }

  if (range?.end != null && range.end > totalLines)
    summary += ` (requested end ${range.end} exceeds file length ${totalLines})`;

  return executed(segments.join('\n'), summary);
}
