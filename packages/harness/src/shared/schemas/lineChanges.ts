import { Schema } from 'effect';
import { NonNegativeIntSchema } from './nonNegativeInt';

/** The lines an edit added and removed. */
export const LineChangesSchema = Schema.Struct({
  added: NonNegativeIntSchema,
  removed: NonNegativeIntSchema,
});
export type LineChanges = typeof LineChangesSchema.Type;
