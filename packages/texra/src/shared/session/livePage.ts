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
  /** For the person's own copy, in the conversation on their screen: the name
   *  the model gave, which can be the title of a page written in an answer. */
  open: Schema.optional(Schema.String),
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

/** How the note a message ends with begins, as the model is told. */
export const PAGES_USED = 'Pages used';

/** How the note says what the person points at, as the model is told. */
export const POINTING_AT = 'pointing at';

/** The longest state of a page that a message carries. */
const MAX_PAGE_STATE = 4000;

/** `message` as the person wrote or chose it, without {@link pagesUsed}. */
export const withoutPagesUsed = (message: string): string =>
  message.split(`\n\n[${PAGES_USED}: `, 1).join('');

/**
 * What a message says of the pages used since the last one: their names, the
 * state each keeps with `tell`, and what the person points at in the last. It
 * is part of the message, so the person sees what was sent. The page wrote
 * all of it, which could say anything, so each stays on one line in a code
 * span that it cannot close.
 */
export function pagesUsed(
  pages: Iterable<{
    readonly page: {
      readonly name: string;
      readonly state: string | undefined;
    };
  }>,
  pointing?: string,
): string {
  const code = (text: string) =>
    `\`${text.replaceAll(/[\r\n\u2028\u2029]+/g, ' ').replaceAll('`', '\\u0060')}\``;
  const uses = Array.from(pages, ({ page }) => {
    const name = code(page.name);
    const { state } = page;
    if (state === undefined) return name;
    if (state.length > MAX_PAGE_STATE)
      return `${name} (its state is too long to send: ${state.length} characters)`;
    return `${name} ${code(state)}`;
  });
  if (uses.length === 0) return '';
  if (pointing !== undefined) uses.push(`${POINTING_AT} ${code(pointing)}`);
  return `\n\n[${PAGES_USED}: ${uses.join(', ')}]`;
}
