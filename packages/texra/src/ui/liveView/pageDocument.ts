/**
 * The document a live view's frame loads: the page as the model wrote it,
 * after the frame's own policy, script and styles. Nothing of the page's text
 * is moved, so a line an error names is a line of the page.
 */

// Third-party imports
import { Array as Arr, Effect } from 'effect';

// Local imports
import { escapeAttr } from '@texra-ai/worldline/schemas';
import type { PageSession } from '@ui/progress/uiEvents';
import FRAME_STYLES from './frame.css?inline';
import FRAME_SCRIPT from './frame.js?raw';

/** The libraries every page is given, in the order their scripts run: Plot
 *  draws with D3. Read with the first page drawn, since the app itself uses
 *  neither. */
const libraries = Effect.promise(() =>
  Promise.all([
    import('../../../node_modules/d3/dist/d3.min.js?raw'),
    import('../../../node_modules/@observablehq/plot/dist/plot.umd.min.js?raw'),
  ]),
);

/** The variables a page is given, and the app's token behind each. */
const THEME = {
  text: '--wa-color-text-normal',
  muted: '--wa-color-text-quiet',
  surface: '--wa-color-surface-default',
  raised: '--wa-color-surface-raised',
  border: '--wa-color-surface-border',
  accent: '--wa-color-brand-fill-loud',
  success: '--color-success',
  warning: '--color-warning',
  error: '--color-error',
  'chart-1': '--wa-color-chart-1',
  'chart-2': '--wa-color-chart-2',
  'chart-3': '--wa-color-chart-3',
  'chart-4': '--wa-color-chart-4',
  'chart-5': '--wa-color-chart-5',
  'chart-6': '--wa-color-chart-6',
  font: '--font-family',
  mono: '--wa-font-family-mono',
} as const;

/** The theme as `element` has it now. */
export function themeStyles(element: Element): string {
  const style = getComputedStyle(element);
  const variables = Object.entries(THEME).map(
    ([name, token]) => `--${name}:${style.getPropertyValue(token)}`,
  );
  return `:root{color-scheme:${style.colorScheme};--font-size:${style.fontSize};${variables.join(';')}}`;
}

/** An address without a scheme, which names a file of the project. Only one
 *  in quotes can hold spaces. */
const LOCAL = String.raw`(?![a-z][a-z\d+.-]*:|\/\/|#)(?:(?<=")[^">]+|(?<=')[^'>]+|(?<!["'])[^"'\s>]+)`;
const LOCAL_SCRIPT = new RegExp(
  String.raw`(<script\b[^>]*?\ssrc\s*=\s*["']?)(${LOCAL})([^>]*>)`,
  'gi',
);
const LOCAL_STYLES = new RegExp(
  String.raw`<link\b[^>]*?\shref\s*=\s*["']?(${LOCAL}\.css)\b[^>]*>`,
  'gi',
);

/** Where `address`, as a page in `folder` writes it, lies in the project. */
const projectPath = (folder: string, address: string): string =>
  decodeURIComponent(
    new URL(address, `project:///${folder}`).pathname.slice(1),
  );

/** The text of a project file, read as the `data:` address the host built. */
export const textOf = (url: string): Effect.Effect<string> =>
  Effect.promise(async () => (await fetch(url)).text());

/** The script that stands in the page for a file that could not be read: the
 *  page runs without the file and reports why. In a comment it does nothing,
 *  as the tag it replaces did. */
const unread = (message: string): string =>
  `<script>throw new Error(${JSON.stringify(message).replaceAll('<', '\\u003c')})</script>`;

/**
 * `html` with the project's scripts and style sheets it names read into it,
 * in place: a page's libraries can be files beside it.
 */
const withProjectFiles = Effect.fnUntraced(function* (
  html: string,
  folder: string,
  readFile: PageSession['readFile'],
) {
  /** `tag` with its file in it. */
  const filled = (
    address: string,
    tag: (file: string) => Effect.Effect<string>,
  ) =>
    readFile(projectPath(folder, address)).pipe(
      Effect.flatMap(tag),
      Effect.catch(({ message }) => Effect.succeed(unread(message))),
    );
  // The page's own closing tag ends whichever script stands here.
  const scripts = yield* Effect.forEach(
    [...html.matchAll(LOCAL_SCRIPT)],
    (match) => {
      const [, before, , after] = match;
      return filled(Arr.getUnsafe(match, 2), (url) =>
        Effect.succeed(`${before}${url}${after}`),
      );
    },
    { concurrency: 'unbounded' },
  );
  // With the link's attributes, its `media` among them, and on one line, so
  // the page's own lines keep their numbers.
  const styles = yield* Effect.forEach(
    [...html.matchAll(LOCAL_STYLES)],
    (match) =>
      filled(Arr.getUnsafe(match, 1), (url) =>
        Effect.map(
          textOf(url),
          (css) =>
            `${match[0].replace(/^<link/i, '<style')}${css.replaceAll('\n', ' ')}</style>`,
        ),
      ),
    { concurrency: 'unbounded' },
  );
  let script = 0;
  let sheet = 0;
  return html
    .replace(LOCAL_SCRIPT, () => Arr.getUnsafe(scripts, script++))
    .replace(LOCAL_STYLES, () => Arr.getUnsafe(styles, sheet++));
});

/** Every script of `html` allowed to run under the app page's policy. */
const withNonce = (html: string, nonce: string): string =>
  html.replace(/<script\b/gi, `<script nonce=${nonce}`);

/** What a frame loads to be given its document in parts, as they arrive.
 *  Opening the document takes every listener off the window. */
export const emptyDocument = (nonce: string): string =>
  withNonce(
    `<!doctype html><script>
addEventListener('message', function take({ source, data }) {
  if (source !== parent || data.kind !== 'write') return;
  if (data.first) {
    document.open();
    addEventListener('message', take);
  }
  document.write(data.html);
  if (data.last) document.close();
});
</script>`,
    nonce,
  );

/**
 * The next part of the frame's document, the frame's own before the `first`.
 * `html` ends where a tag does, or where the page does. `folder` is the
 * page's own in the project, ending in a slash (empty for the root), which
 * its relative addresses start from.
 * `nonce` is the app page's, whose policy the frame inherits; the frame's own
 * holds wherever the page has none, an exported conversation opened from disk.
 * A page that `scrolls` stands in a window of its own size.
 */
export const pageDocument = Effect.fnUntraced(function* (page: {
  readonly html: string;
  readonly first: boolean;
  readonly folder: string;
  readonly theme: string;
  readonly nonce: string;
  readonly scrolls: boolean;
  readonly readFile: PageSession['readFile'];
}) {
  const { folder, nonce, theme } = page;
  const html = yield* withProjectFiles(page.html, folder, page.readFile);
  if (!page.first) return withNonce(html, nonce);
  // A script must pass this policy and the app page's. That one asks for the
  // nonce, which lets a script come from anywhere; this one says from where.
  const policy = [
    "default-src 'none'",
    "script-src 'unsafe-inline' data: blob:",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'font-src data:',
    'connect-src data: blob:',
    'worker-src blob:',
  ].join('; ');
  const before = [
    '<!doctype html><meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    // Otherwise the app's own address, and a link to a part of the page would
    // leave the page.
    '<base href="about:srcdoc">',
    `<style>${FRAME_STYLES}</style>`,
    `<style id="live-view-theme">${theme}</style>`,
    // `frame.css` hides the bar of a page whose frame is as tall as it is.
    ...(page.scrolls ? ['<style>:root{scrollbar-width:thin}</style>'] : []),
    ...(yield* libraries).map(
      (library) => `<script>${library.default}</script>`,
    ),
  ].join('\n');
  // The script counts the lines before the page, its own among them.
  const linesBefore = (before + FRAME_SCRIPT).split('\n').length;
  const script = `<script data-folder="${escapeAttr(folder)}" data-lines-before="${linesBefore}">${FRAME_SCRIPT}</script>`;
  return withNonce(`${before}\n${script}${html}`, nonce);
});
