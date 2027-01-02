/**
 * Markdown → HTML processor preconfigured with the TeXRA KaTeX math pipeline:
 * `markdown-it-texmath` over the KaTeX engine with the project macro set,
 * plus the shared hljs highlight hook. Single wiring point for HTML-targeting
 * hosts (the progress view webview).
 *
 * The texmath and KaTeX imports live here, not in `createMarkdownRenderer`,
 * so hosts that never render math (the CLI TUI) keep them out of their
 * bundle. Import directly from `@ui/markdown/katexHtmlProcessor`.
 */

import { Array as Arr } from 'effect';
import katex, { type KatexOptions } from 'katex';
import { LRUCache } from 'lru-cache';
import type { Token } from 'markdown-it';
import texmath from 'markdown-it-texmath';

import { escapeAttr } from '@texra-ai/worldline/schemas';
import { highlightCode } from '@ui/highlighting/highlightCode';

import {
  MARKDOWN_CACHE_LIMITS,
  createMarkdownProcessor,
  latexRestorersOf,
} from './createMarkdownProcessor';
import {
  createMarkdownRenderer,
  type MarkdownItInstance,
} from './createMarkdownRenderer';
import { katexMacros } from './katexMacros';

/** CSS colour for KaTeX parse errors: the design system's error token. */
const ERROR_COLOR = 'var(--color-error)';

/** The token types whose content prints as written. */
const PLAIN_TOKENS: ReadonlySet<string> = new Set([
  'fence',
  'code_block',
  'code_inline',
]);

/** The info string of a fence that holds an interactive view, as the entry
 *  agent's prompt names it. */
const LIVE_VIEW_FENCE = 'html live';

/** The delimiter set every host renders; texmath takes it verbatim. */
const DELIMITERS = Object.freeze(['dollars', 'brackets', 'beg_end']);

const PARAGRAPH_INTERRUPTION_CHAINS = Object.freeze([
  'paragraph',
  'reference',
  'blockquote',
  'list',
]);

const PROJECT_MACROS = Object.entries(katexMacros);

/** Whether `macros` still holds the project set and nothing else. KaTeX
 *  leaves the tag of the last `\tag` there and clears it before each
 *  formula, so it changes none. */
const holdsProjectMacros = (macros: Readonly<Record<string, unknown>>) =>
  PROJECT_MACROS.every(([name, value]) => macros[name] === value) &&
  Object.keys(macros).every(
    (name) => Object.hasOwn(katexMacros, name) || name === '\\df@tag',
  );

/** The formulas typeset with the project's macros, by display mode and
 *  source: text that streams in is rendered again as it grows, and only its
 *  last formula can be new. */
const typeset = new LRUCache<string, string>(MARKDOWN_CACHE_LIMITS);
/** The macros of each document that defined one of its own: a formula after
 *  the definition may mean something else there. */
const redefined = new WeakSet<object>();

/** KaTeX as texmath calls it. texmath keeps the first engine it is given for
 *  every processor of the page, so they share this one. KaTeX hides its
 *  visual glyphs from screen readers. Give each formula its TeX source
 *  instead of building a hidden second tree. */
const engine = {
  renderToString(
    tex: string,
    options: KatexOptions & { readonly macros: Record<string, string> },
  ): string {
    const { macros, displayMode } = options;
    const key = `${displayMode === true}\0${tex}`;
    const held = redefined.has(macros) ? undefined : typeset.get(key);
    if (held !== undefined) return held;
    // texmath inserts the result as a String.replace replacement.
    const label = escapeAttr(tex).replaceAll('$', '&#36;');
    const html = `<span role="math" aria-label="${label}">${katex.renderToString(tex, options)}</span>`;
    if (!redefined.has(macros)) {
      if (holdsProjectMacros(macros))
        typeset.set(key, html, { size: key.length + html.length });
      else redefined.add(macros);
    }
    return html;
  },
};

/** The fenced blocks highlighted, by language and code, for the same reason
 *  as the formulas: only the last block of a growing text can be new. */
const highlighted = new LRUCache<string, string>(MARKDOWN_CACHE_LIMITS);

function highlight(code: string, lang: string): string {
  const key = `${lang}\0${code}`;
  const held = highlighted.get(key);
  if (held !== undefined) return held;
  const html = highlightCode(code, lang);
  highlighted.set(key, html, { size: key.length + html.length });
  return html;
}

/** Allow the display-math rules to interrupt an adjacent paragraph. */
function addDisplayMathParagraphInterruptions(md: MarkdownItInstance): void {
  const blockRules = [
    ...texmath.rules.dollars.block,
    ...texmath.rules.brackets.block,
    ...texmath.rules.beg_end.block,
  ];

  for (const [index, rule] of blockRules.entries()) {
    md.block.ruler.before(
      'paragraph',
      `texmath_block_interrupt_${index}`,
      texmath.block(rule),
      { alt: [...PARAGRAPH_INTERRUPTION_CHAINS] },
    );
  }
}

interface HtmlProcessor {
  /** The HTML of a finished text, which the processor keeps. */
  readonly html: (source: string) => string;
  /** The HTML of each top-level block of a text still growing, so that a
   *  view can replace only the blocks that changed. None is kept: nothing
   *  asks for the same length again. */
  readonly blocks: (source: string) => readonly string[];
}

/** `livePages` draws the web pages a text holds or names, which run their
 *  code as they are shown: for the assistant's finished answers only. */
export function createKatexHtmlProcessor({
  livePages = false,
} = {}): HtmlProcessor {
  // texmath hands this one object to every KaTeX call, and KaTeX writes a
  // `\gdef` into its `macros`. Each document starts from a fresh copy of the
  // project set, so a definition lasts for the document that makes it.
  const katexOptions = {
    output: 'html',
    throwOnError: false,
    errorColor: ERROR_COLOR,
    macros: { ...katexMacros },
  };
  const renderer = createMarkdownRenderer({
    highlight,
    configure: (md) => {
      md.use(texmath, {
        engine,
        delimiters: [...DELIMITERS],
        katexOptions,
      });
      md.core.ruler.before('normalize', 'katex_fresh_macros', () => {
        katexOptions.macros = { ...katexMacros };
      });
      // A reference set aside is put back as its command wherever markup
      // means nothing: the text KaTeX typesets, code (which the highlighter
      // would also split the placeholder in), an image's alternative text
      // and an attribute's value such as a link's address.
      md.core.ruler.push('katex_reference_sources', (state) => {
        const restore = latexRestorersOf(state.env)?.referenceSources;
        if (restore === undefined) return;
        const restoreIn = (token: Token, plain: boolean): void => {
          // Display equations use the opening delimiter as their tag.
          if (
            plain ||
            token.type.startsWith('math_') ||
            PLAIN_TOKENS.has(token.type)
          )
            token.content = restore(token.content);
          // A list's `start` is a number, which holds no reference.
          for (const attr of token.attrs ?? [])
            if (typeof attr[1] === 'string') attr[1] = restore(attr[1]);
          for (const child of token.children ?? [])
            restoreIn(child, plain || token.type === 'image');
        };
        for (const token of state.tokens) restoreIn(token, false);
      });
      addDisplayMathParagraphInterruptions(md);
      // A picture named by a path is a file of the project, which only the
      // host can read: the view's <project-image> asks for it. One named by
      // an address (https:, data:) stays an <img>, loaded or refused by the
      // page's content policy. A scheme has two letters or more, so a
      // Windows drive letter is a path.
      const drawImage = md.renderer.rules.image;
      md.renderer.rules.image = (tokens, idx, options, env, self) => {
        const token = Arr.getUnsafe(tokens, idx);
        const src = String(token.attrGet('src') ?? '');
        if (drawImage && /^[a-z][a-z\d+.-]+:/i.test(src))
          return drawImage(tokens, idx, options, env, self);
        const path = md.utils.lib.mdurl.decode(src);
        const alt = self.renderInlineAsText(token.children ?? [], options, env);
        // A page of the project is drawn live, as a fence that holds one is.
        if (livePages && /\.html?$/i.test(path))
          return `<live-view path="${escapeAttr(path)}" alt="${escapeAttr(alt)}"></live-view>`;
        return `<project-image path="${escapeAttr(path)}" alt="${escapeAttr(alt)}"></project-image>`;
      };
      // A page the answer holds is drawn by <live-view>, which runs it in a
      // sandboxed frame. A fence the message never closed is code
      // that was cut short, and stays code.
      const drawFence = md.renderer.rules.fence;
      md.renderer.rules.fence = (tokens, idx, options, env, self) => {
        const { info, content, map } = Arr.getUnsafe(tokens, idx);
        const lines = content.split('\n').length - 1;
        const closed = map !== null && map[1] - map[0] === lines + 2;
        if (livePages && closed && info.trim() === LIVE_VIEW_FENCE)
          return `<live-view source="${escapeAttr(content)}"></live-view>`;
        return drawFence?.(tokens, idx, options, env, self) ?? '';
      };
    },
  });
  const blocks = createMarkdownProcessor({
    render: (source, env) => {
      const tokens = renderer.parse(source, env);
      const rendered: string[] = [];
      let start = 0;
      for (const [index, { level, nesting }] of tokens.entries()) {
        // A block ends at the top-level token that opens nothing.
        if (level > 0 || nesting > 0) continue;
        const block = tokens.slice(start, index + 1);
        rendered.push(renderer.renderer.render(block, renderer.options, env));
        start = index + 1;
      }
      return rendered;
    },
  });
  const cache = new LRUCache<string, string>(MARKDOWN_CACHE_LIMITS);
  return {
    blocks,
    html: (source) => {
      const cached = cache.get(source);
      if (cached !== undefined) return cached;
      const html = blocks(source).join('');
      if (html) cache.set(source, html, { size: source.length + html.length });
      return html;
    },
  };
}
