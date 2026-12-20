import { Duration, Schema } from 'effect';

/** How long the member can answer a review sent to Slack. */
export const BOT_REVIEW_WINDOW = Duration.hours(24);

/** The actual destination and text awaiting a person's approval. The reply
 * can only approve or decline this operation, never change its arguments. */
const destination = {
  project: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
};
export const BotReview = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('slack'),
    name: Schema.NonEmptyString,
    member: Schema.NonEmptyString,
    channel: Schema.NonEmptyString,
    thread: Schema.optional(Schema.String),
    instruction: Schema.NonEmptyString,
  }),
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
export type BotReview = typeof BotReview.Type;

/** The same action is offered in the window or in the originating thread. */
export function botReviewLabels({ name, kind }: BotReview) {
  return {
    slack: [`Send a Slack message in ${name}?`, 'Send'],
    start: [`Start a task in ${name}?`, 'Start task'],
    send: [`Send a message in ${name}?`, 'Send message'],
    open: [`Add ${name} to Projects?`, 'Open project'],
    show: [`Open and switch to ${name}?`, 'Show project'],
    close: [`Close ${name} in TeXRA?`, 'Close project'],
  }[kind];
}
