/**
 * An HTML page of the project that a live view draws
 * (`@ui/liveView/LiveView`), as the agent that wrote it looks at it: the
 * window draws the page out of sight and answers with what came of it.
 */
import { Schema } from 'effect';

import { PositiveIntSchema } from '@texra-ai/worldline/schemas';

export const PageLookSchema = Schema.Struct({
  /** Inside the project, absolute or relative to it. */
  path: Schema.String,
  /** The person's own copy, in the conversation on their screen. */
  open: Schema.Boolean,
  /** The page as the model named it, which for an open one can be the title
   *  of a page written in an answer. */
  title: Schema.String,
  /** The page's width in CSS pixels; a reply's own when absent. */
  width: Schema.optional(PositiveIntSchema),
  /** The body of an async function, run in the page before the picture. */
  script: Schema.String,
});
export type PageLook = typeof PageLookSchema.Type;

export const PageReportSchema = Schema.Struct({
  /** The drawn page as a `data:` address, and its size in CSS pixels; absent
   *  when it could not be drawn. */
  picture: Schema.optional(
    Schema.Struct({
      url: Schema.String,
      width: Schema.Finite,
      height: Schema.Finite,
    }),
  ),
  /** What the script returned, as text. */
  value: Schema.optional(Schema.String),
  /** What the page threw or was refused, in order. */
  errors: Schema.Array(Schema.String),
  /** What the page wrote to its console, in order. */
  said: Schema.Array(Schema.String),
  /** The pages this view has open, when the one asked for is not among
   *  them. */
  onScreen: Schema.optional(Schema.Array(Schema.String)),
});
export type PageReport = typeof PageReportSchema.Type;

/** A project file a page asked for could not be read. */
export class PageFileUnreadable extends Schema.TaggedError<PageFileUnreadable>()(
  'PageFileUnreadable',
  { message: Schema.String },
) {}
