// Configurable markdown-it factory shared by the webview (HTML output) and
// the CLI TUI (ANSI output).
//
// The factory takes a highlight hook and an optional `configure` hook. Math
// is wired by the caller through a `usePlugin` callback (see
// `katexHtmlProcessor`) so non-math hosts — the CLI TUI in particular —
// don't pull `markdown-it-texmath` into their bundle.

import MarkdownIt from 'markdown-it';

/** Instance type for the markdown-it renderer (`new MarkdownIt(...)`). */
export type MarkdownItInstance = InstanceType<typeof MarkdownIt>;

interface MarkdownRendererConfig {
  /**
   * Code-fence highlighter — same shape as markdown-it's `highlight` option.
   * The webview returns HTML; the CLI host returns an ANSI-coloured string.
   */
  readonly highlight: (code: string, lang: string) => string;
  /**
   * Caller-supplied plugin hook — runs once after `new MarkdownIt(...)`. The
   * webview uses this to wire `markdown-it-texmath`; the CLI host omits it so
   * the texmath dependency stays out of the CLI bundle.
   */
  readonly usePlugin?: (md: MarkdownItInstance) => MarkdownItInstance;
  /**
   * Hook to mutate the constructed `MarkdownIt` instance — typically used to
   * swap `md.renderer.rules.*` to emit ANSI instead of HTML.
   */
  readonly configure?: (md: MarkdownItInstance) => void;
}

/**
 * Parser flags every renderer in the repo is built with. Exported so the
 * beg_end probe in `createMarkdownProcessor` parses under the same flags as
 * the renderer whose output it is protecting.
 */
export const MARKDOWN_PARSER_OPTIONS = Object.freeze({
  breaks: false,
  linkify: true,
  html: false,
});

/**
 * OpenAI reasoning summaries sometimes omit the line break before a bold
 * heading mid-sentence (`….**Heading**`). Put a soft break between the two
 * where the parser found text ending in a period followed by bold text
 * starting with a capital, so code, math and a `**` that opens nothing are
 * left as written.
 */
function breakBeforeBoldHeading(md: MarkdownItInstance): void {
  md.core.ruler.after('inline', 'break_before_bold_heading', (state) => {
    for (const block of state.tokens) {
      const children = block.children;
      if (block.type !== 'inline' || children == null) continue;
      for (let i = children.length - 2; i > 0; i--) {
        if (
          children[i].type === 'strong_open' &&
          children[i].markup === '**' &&
          children[i - 1].type === 'text' &&
          children[i - 1].content.endsWith('.') &&
          children[i + 1].type === 'text' &&
          /^[A-Z]/.test(children[i + 1].content)
        ) {
          children.splice(i, 0, new state.Token('softbreak', 'br', 0));
        }
      }
    }
  });
}

export function createMarkdownRenderer(
  config: MarkdownRendererConfig,
): MarkdownItInstance {
  let md = new MarkdownIt({
    ...MARKDOWN_PARSER_OPTIONS,
    highlight: config.highlight,
  });
  md.linkify.set({ fuzzyLink: true, urlAuth: true });
  breakBeforeBoldHeading(md);
  if (config.usePlugin) md = config.usePlugin(md);
  config.configure?.(md);
  return md;
}
