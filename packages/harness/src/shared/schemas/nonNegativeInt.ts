import { Schema } from 'effect';

/** A whole number that is zero or more: a count, a size, an offset. */
export const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
);

/** A whole number that is one or more: a sequence number, a version, a
 *  limit, a millisecond timestamp. */
export const PositiveIntSchema = Schema.Int.check(Schema.isGreaterThan(0));
