// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import { withLogChannel } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';

const CHANNEL = 'htmlToMarkdown';

/** The page or message could not be converted; the message says why. */
class HtmlUnconverted extends Schema.TaggedError<HtmlUnconverted>()(
  'HtmlUnconverted',
  { message: Schema.String, cause: Schema.Defect() },
) {}

/** The widest `colspan` kept. The table plugin writes one cell for each
 *  column a span claims, and a page can claim any number. */
const MAX_COLSPAN = 20;

/** What KaTeX and Wikipedia draw beside a formula's MathML: the same formula
 *  again, for the eye. */
const isSecondDrawing = (node: HTMLElement): boolean =>
  /\b(katex-html|mwe-math-fallback-image)/.test(node.className) &&
  node.previousElementSibling?.querySelector('math') != null;

/** TeX with its bars named, for a table cell: the table plugin writes every
 *  `|` there as `\|`, which in TeX turns |G| into a norm. A column rule in an
 *  array's preamble has no other name and stays. */
const withNamedBars = (tex: string): string =>
  tex.replaceAll(
    /\\begin\{array\}\{(?:[^{}]|\{[^{}]*\})*\}|\\[^]|\|/g,
    (token) =>
      ({ '|': String.raw`\vert `, '\\|': String.raw`\Vert ` })[token] ?? token,
  );

/**
 * HTML as Markdown for model-facing context, one configuration for every
 * caller. The converter and the DOM it parses into load with the first page.
 *
 * `.remove(['style', 'script'])` matters for correctness, not tidiness:
 * Turndown's default rules keep the *text* of `<style>` and `<script>`
 * elements, so without it every inline CSS rule and every line of inline
 * JavaScript on a page is handed to the model as prose. The GFM plugin is what
 * keeps a `<table>` a table instead of a run of orphan cells. A formula reads
 * as TeX: the text of its MathML alone writes a/b as `ab`.
 */
export const htmlToMarkdown = (
  html: string,
): Effect.Effect<string, HtmlUnconverted> =>
  Effect.tryPromise({
    try: async () => {
      const [{ default: TurndownService }, { gfm }, { MathMLToLaTeX }] =
        await Promise.all([
          import('turndown'),
          import('@joplin/turndown-plugin-gfm'),
          import('mathml-to-latex'),
        ]);
      const unread: string[] = [];
      const service = new TurndownService({
        bulletListMarker: '-',
        codeBlockStyle: 'fenced',
        emDelimiter: '*',
        headingStyle: 'atx',
        strongDelimiter: '**',
      })
        .remove(['style', 'script'])
        .use(gfm);
      // A rule, not `remove`, which the rule for images comes before.
      service.addRule('secondDrawing', {
        filter: isSecondDrawing,
        replacement: () => '',
      });
      service.addRule('formula', {
        // The innermost alone: the converter writes a formula again for each
        // `<math>` nested in it, and a page can nest any number.
        filter: (node) =>
          node.nodeName === 'math' && !node.querySelector('math'),
        replacement: (content, node) => {
          // cast: the filter accepts elements only.
          const math = node as HTMLElement;
          let tex = math
            .querySelector('annotation[encoding="application/x-tex"]')
            ?.textContent?.trim();
          if (!tex) {
            try {
              // XML has no `&nbsp;`, which HTML writes for the character.
              tex = MathMLToLaTeX.convert(
                math.outerHTML.replaceAll('&nbsp;', '\u00a0'),
              ).trim();
            } catch (error) {
              unread.push(toErrorMessage(error));
              return content;
            }
          }
          // Markup the converter's parser rejects comes back empty.
          if (!tex) {
            if (content.trim()) unread.push('The MathML converted to nothing');
            return content;
          }
          if (math.closest('td, th')) tex = withNamedBars(tex);
          return math.getAttribute('display') === 'block'
            ? `$$${tex}$$`
            : `$${tex}$`;
        },
      });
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
      // XML writes MathML under a prefix (`<mml:math>`), which an HTML parser
      // takes for unknown elements.
      const unprefixed = html.replaceAll(/(<\/?)mml:/gi, '$1');
      return { markdown: service.turndown(unprefixed), unread };
    },
    catch: (cause) =>
      new HtmlUnconverted({
        message: `Failed to convert HTML to Markdown: ${toErrorMessage(cause)}`,
        cause,
      }),
  }).pipe(
    Effect.tap(({ unread }) =>
      unread.length === 0
        ? Effect.void
        : Effect.logWarning(
            `Formulas kept as plain text: ${unread.length}. First reason: ${unread[0]}`,
          ),
    ),
    Effect.map(({ markdown }) => markdown),
    withLogChannel(CHANNEL),
  );
