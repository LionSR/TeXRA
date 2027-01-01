// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import { toErrorMessage } from '@utils/errors/errorMessage';

/** The page or message could not be converted; the message says why. */
class HtmlUnconverted extends Schema.TaggedError<HtmlUnconverted>()(
  'HtmlUnconverted',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** The widest `colspan` kept. The table plugin writes one cell for each
 *  column a span claims, and a page can claim any number. */
const MAX_COLSPAN = 20;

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
        import('@joplin/turndown-plugin-gfm'),
      ]);
      const service = new TurndownService({
        bulletListMarker: '-',
        codeBlockStyle: 'fenced',
        emDelimiter: '*',
        headingStyle: 'atx',
        strongDelimiter: '**',
      })
        .remove(['style', 'script'])
        .use(gfm);
      // Without its span the cell is an ordinary one, for the plugin's rule.
      service.addRule('endlessCell', {
        filter: (node) =>
          (node.nodeName === 'TD' || node.nodeName === 'TH') &&
          Number(node.getAttribute('colspan')) > MAX_COLSPAN,
        replacement: (content, node, options) => {
          // cast: the filter accepts table cells only.
          const cell = node as HTMLElement;
          cell.removeAttribute('colspan');
          return (
            service.rules.forNode(cell).replacement?.(content, cell, options) ??
            content
          );
        },
      });
      return service.turndown(html);
    },
    catch: (cause) =>
      new HtmlUnconverted({
        message: `Failed to convert HTML to Markdown: ${toErrorMessage(cause)}`,
        cause,
      }),
  });
