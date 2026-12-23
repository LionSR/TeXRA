// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import { toErrorMessage } from '@utils/errors/errorMessage';

/** The page or message could not be converted; the message says why. */
class HtmlUnconverted extends Schema.TaggedError<HtmlUnconverted>()(
  'HtmlUnconverted',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/**
 * HTML as Markdown for model-facing context, one configuration for every
 * caller. The converter and the DOM it parses into load with the first page.
 *
 * `.remove(['style', 'script'])` matters for correctness, not tidiness:
 * Turndown's default rules keep the *text* of `<style>` and `<script>`
 * elements, so without it every inline CSS rule and every line of inline
 * JavaScript on a page is handed to the model as prose. The GFM plugin is what
 * keeps a `<table>` a table instead of a run of orphan cells.
 */
export const htmlToMarkdown = (
  html: string,
): Effect.Effect<string, HtmlUnconverted> =>
  Effect.tryPromise({
    try: async () => {
      const [{ default: TurndownService }, { gfm }] = await Promise.all([
        import('turndown'),
        import('turndown-plugin-gfm'),
      ]);
      return new TurndownService({
        bulletListMarker: '-',
        codeBlockStyle: 'fenced',
        emDelimiter: '*',
        headingStyle: 'atx',
        strongDelimiter: '**',
      })
        .remove(['style', 'script'])
        .use(gfm)
        .turndown(html);
    },
    catch: (cause) =>
      new HtmlUnconverted({
        message: `Failed to convert HTML to Markdown: ${toErrorMessage(cause)}`,
        cause,
      }),
  });
