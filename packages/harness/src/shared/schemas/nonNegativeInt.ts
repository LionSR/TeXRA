import { Schema } from 'effect';

/** A whole number that is zero or more: a count, a size, an offset. */
export const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
);

/** A whole number that is one or more: a sequence number, a version, a
 *  limit, a millisecond timestamp. */
export const PositiveIntSchema = Schema.Int.check(Schema.isGreaterThan(0));

/** A 1-based editor coordinate (a line or a column), shown to a model as
 *  `minimum: 1`. Distinct from `PositiveIntSchema`, whose `exclusiveMinimum: 0`
 *  is the spelling the wire and persisted rows use for the same range. */
export const OneBasedLineSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
);
