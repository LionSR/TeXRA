import { Schema } from 'effect';
import { NonNegativeIntSchema } from './nonNegativeInt';

/** The lines an edit added and removed. */
export const LineChangesSchema = Schema.Struct({
  added: NonNegativeIntSchema,
  removed: NonNegativeIntSchema,
});
export type LineChanges = typeof LineChangesSchema.Type;

/** One unified-diff hunk: the line ranges it spans on each side, and its
 *  lines, each marked ` `, `-` or `+` (`\` notes a missing final newline). */
export const DiffHunkSchema = Schema.Struct({
  oldStart: Schema.Int,
  oldLines: Schema.Int,
  newStart: Schema.Int,
  newLines: Schema.Int,
  lines: Schema.Array(Schema.String),
});
export type DiffHunk = typeof DiffHunkSchema.Type;

/**
 * Hunks as unified-diff text lines, each preceded by its header. One header
 * policy: a `,1` range is omitted, the form `diff -u` and `git diff` emit.
 */
export function formatHunkLines(hunks: readonly DiffHunk[]): string[] {
  const range = (start: number, lines: number) =>
    lines === 1 ? String(start) : `${start},${lines}`;
  return hunks.flatMap((hunk) => [
    `@@ -${range(hunk.oldStart, hunk.oldLines)} +${range(hunk.newStart, hunk.newLines)} @@`,
    ...hunk.lines,
  ]);
}
