import { Schema } from 'effect';

/** The actual destination and text awaiting a person's approval. The reply
 * can only approve or decline this operation, never change its arguments. */
const destination = {
  project: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
};
export const CoordinatorReview = Schema.Union([
  Schema.Struct({
    ...destination,
    kind: Schema.Literals(['open', 'show', 'close']),
  }),
  Schema.Struct({
    ...destination,
    kind: Schema.Literal('start'),
    model: Schema.NullOr(Schema.String),
    instruction: Schema.NonEmptyString,
  }),
  Schema.Struct({
    ...destination,
    kind: Schema.Literal('send'),
    title: Schema.String,
    task: Schema.NonEmptyString,
    instruction: Schema.NonEmptyString,
  }),
]);
export type CoordinatorReview = typeof CoordinatorReview.Type;
