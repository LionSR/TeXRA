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
