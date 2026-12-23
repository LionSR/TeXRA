// CLI host's ANSI markdown adapter — builds on the shared `@ui/markdown`
// factory but swaps `MarkdownIt`'s HTML renderer rules for ANSI-emitting ones.
//
// Math is intentionally disabled in the CLI: terminals can't render KaTeX
// HTML, and a text-mode math engine would only obscure the source. `$…$`
// blocks fall through as plain markdown text (dim).
//
// The fence highlighter prints the spans `highlightSpans` marks, the ones the
// webviews style, in terminal colors.
//
// Model text carries HTML now and then (`<strong>`, `<br>`, `<p>`, …). The
// terminal prints text, never HTML, so unlike the webview it lets markdown-it
// tokenize tags (`html: true`) and turns the known ones into the tokens their
// markdown equivalents produce (`applyHtmlTags`); every other tag prints as
// its literal text.

import { Array as Arr, Number as Num } from 'effect';
import Table from 'cli-table3';
import { LRUCache } from 'lru-cache';
import MarkdownIt, {
  type RendererRule,
  type StateCore,
  type Token,
} from 'markdown-it';
import stringWidth from 'string-width';

import { highlightSpans } from '@ui/highlighting/highlightCode';
import { colorer } from '@cli/runtime/terminal/style';
import { wrapAnsiToWidth } from '@cli/tui/ansiWrap';
import { isTuiColorEnabled } from '@cli/tui/noColorOutput';
import {
  MARKDOWN_CACHE_LIMITS,
  createMarkdownProcessor,
  latexRestorersOf,
} from '@ui/markdown/createMarkdownProcessor';
import {
  createMarkdownRenderer,
  type MarkdownItInstance,
} from '@ui/markdown/createMarkdownRenderer';
import { LIST_BULLET, QUOTE_BAR, RULE } from '@cli/tui/ui/glyphs';

/** SGR open/close codes wrapped through String.fromCharCode so the ESC byte
 *  is never a literal in source (pre-commit hooks have been known to mangle
 *  raw control chars). */
const ESC = String.fromCharCode(27);
const sgr = (code: number): string => `${ESC}[${code}m`;

interface AnsiMarkdownStyle {
  readonly enabled: boolean;
  bold(text: string): string;
  cyan(text: string): string;
  dim(text: string): string;
  gray(text: string): string;
  underline(text: string): string;
  sgr(code: number): string;
}

// One color gate for the whole package: `colorer` hands back the identity
// function when color is off, so there's no need to keep parallel on/off style
// objects (same pattern as `runtime/terminal/style.ts`'s `createCliStyle`). Raw SGR codes
// (strong/em/strikethrough/link) don't go through `colorer`, so `sgr`
// stays explicitly gated.
function ansiMarkdownStyle(colorEnabled: boolean): AnsiMarkdownStyle {
  return {
    enabled: colorEnabled,
    bold: colorer('bold', colorEnabled),
    cyan: colorer('cyan', colorEnabled),
    dim: colorer('dim', colorEnabled),
    gray: colorer('gray', colorEnabled),
    underline: colorer('underline', colorEnabled),
    sgr: colorEnabled ? sgr : () => '',
  };
}

/** The color of each highlight.js class that has one; text in any other
 *  keeps the color around it. */
const TOKEN_FORMAT: Readonly<Record<string, Parameters<typeof colorer>[0]>> =
  Object.freeze({
    'hljs-keyword': 'blue',
    'hljs-literal': 'blue',
    'hljs-name': 'blue',
    'hljs-title class_': 'blue',
    'hljs-attr': 'cyan',
    'hljs-built_in': 'cyan',
    'hljs-type': 'cyan',
    'hljs-title function_': 'yellow',
    'hljs-number': 'green',
    'hljs-comment': 'green',
    'hljs-doctag': 'green',
    'hljs-addition': 'green',
    'hljs-string': 'red',
    'hljs-regexp': 'red',
    'hljs-deletion': 'red',
    'hljs-meta': 'gray',
    'hljs-tag': 'gray',
    'hljs-emphasis': 'italic',
    'hljs-strong': 'bold',
    'hljs-link': 'underline',
  });

/** The parts of highlight.js's output: a span's start, its end, the text. */
const SPAN_PARTS = /<span class="([^"]*)">|<\/span>|([^<]+)/g;
/** The characters highlight.js escapes in that text. */
const ESCAPED: Readonly<Record<string, string>> = Object.freeze({
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
});

function highlightForTui(
  code: string,
  lang: string,
  style: AnsiMarkdownStyle,
): string {
  const trimmed = code.replace(/\n+$/, '');
  const spans = style.enabled ? highlightSpans(trimmed, lang) : null;
  if (spans === null) return style.gray(trimmed);
  const plain = (text: string) => text;
  const colors = [plain];
  let out = '';
  for (const [, token, text] of spans.matchAll(SPAN_PARTS)) {
    const color = colors.at(-1) ?? plain;
    if (text !== undefined)
      // Each line on its own: a color left open would run into the gutter.
      out += text
        .replaceAll(
          /&(?:amp|lt|gt|quot|#x27);/g,
          (escaped) => ESCAPED[escaped] ?? escaped,
        )
        .split('\n')
        .map((line) => (line === '' ? '' : color(line)))
        .join('\n');
    else if (token === undefined) colors.pop();
    else {
      const format = TOKEN_FORMAT[token];
      colors.push(format === undefined ? color : colorer(format, true));
    }
  }
  return out;
}

type ColumnAlign = 'left' | 'center' | 'right';

// markdown-it encodes GFM cell alignment as an inline `text-align` style on the
// `th`/`td` open token; map it to cli-table3's `colAligns` vocabulary.
function columnAlign(style: string | null): ColumnAlign {
  if (style?.includes('right')) return 'right';
  if (style?.includes('center')) return 'center';
  return 'left';
}

const TABLE_MIN_COL_WIDTH = 5;

// cli-table3 pads every cell with one space on each side, so a column's total
// width is its content width + 2.
const TABLE_CELL_PADDING = 2;

// Size each column to its widest cell (display width, ANSI-aware) so a compact
// table stays compact instead of being stretched to fill the terminal. Only
// when the content-sized layout would overflow `width` do we fall back to an
// even split — capping the total so the trailing `wrapAnsiToWidth` hard-wrap
// can't shred the box-drawing borders. cli-table3's total width is the sum of
// the column widths plus one border column per boundary (numCols + 1). Returns
// no widths when there isn't room to cap, letting cli-table3 size to content.
function tableColWidths(
  head: readonly string[],
  rows: readonly (readonly string[])[],
  numCols: number,
  width: number,
): number[] {
  const total = Math.floor(width);
  const usable = total - (numCols + 1);
  // No widths: cli-table3 sizes each column to its content. An `undefined`
  // in their place would replace its default list and fail the layout.
  if (usable < numCols * TABLE_MIN_COL_WIDTH) return [];

  // Natural width per column = widest cell content + padding (clamped to the
  // minimum). `stringWidth` strips ANSI and counts wide glyphs as 2 cells.
  const natural = Array.from({ length: numCols }, (_, col) => {
    let widest = 0;
    for (const row of [head, ...rows]) {
      const cell = row[col];
      if (cell !== undefined) widest = Math.max(widest, stringWidth(cell));
    }
    return Math.max(TABLE_MIN_COL_WIDTH, widest + TABLE_CELL_PADDING);
  });

  // Content fits — keep the table compact (no full-width dead gaps).
  if (Num.sumAll(natural) <= usable) return natural;

  // Content overflows — distribute the usable width evenly and cap at `width`.
  // The leftmost columns take the floor remainder so the table fills `width`.
  const base = Math.floor(usable / numCols);
  const remainder = usable - base * numCols;
  return Array.from({ length: numCols }, (_, col) =>
    col < remainder ? base + 1 : base,
  );
}

// cli-table3 truncates a word that is wider than its cell, replacing the
// omitted suffix with an ellipsis. Pre-wrap only affected cells with TeXRA's
// ANSI- and display-width-aware wrapper; ordinary cells retain cli-table3's
// word-boundary wrapping.
function tableCell(content: string, colWidth: number | undefined): string {
  if (colWidth === undefined) return content;
  const contentWidth = colWidth - TABLE_CELL_PADDING;
  if (content.split(/\s/u).some((word) => stringWidth(word) > contentWidth)) {
    return wrapAnsiToWidth(content, contentWidth);
  }
  return content;
}

// Lay out a parsed markdown table through cli-table3 (borders, per-cell word
// wrap, column widths) rather than hand-rolling alignment math.
function renderAnsiTable(
  head: readonly string[],
  rows: readonly (readonly string[])[],
  aligns: readonly ColumnAlign[],
  width: number,
  style: AnsiMarkdownStyle,
): string {
  const numCols = Math.max(head.length, ...rows.map((row) => row.length), 1);
  const colWidths = tableColWidths(head, rows, numCols, width);
  const styledHead = head
    .map(style.bold)
    .map((cell, col) => tableCell(cell, colWidths[col]));
  const table = new Table({
    head: styledHead,
    colWidths,
    colAligns: Array.from({ length: numCols }, (_, i) => aligns[i] ?? 'left'),
    wordWrap: true,
    // No cli-table3 colorizing — cell content already carries its own ANSI and
    // the border stays the terminal's default foreground.
    style: { head: [], border: [] },
  });
  for (const row of rows) {
    table.push(row.map((cell, col) => tableCell(cell, colWidths[col])));
  }
  const lines = table.toString().split('\n');
  // Rows of one line each need no rule between them: only the head's stays.
  // A row whose cells wrapped is told from the next by its rule.
  const isRule = (line: string): boolean => line.startsWith('├');
  const unwrapped = lines.length === 2 * rows.length + 3;
  const headRule = lines.findIndex(isRule);
  return lines
    .filter((line, i) => !unwrapped || i === headRule || !isRule(line))
    .join('\n');
}

// A tag markdown-it tokenized that the terminal knows how to show. The name
// must end at whitespace, `/` or `>`, so `<strong-x>` or `<bx>` stays text.
const KNOWN_HTML_TAG_RE =
  /^<(\/?)(strong|b|em|i|p|div|br|blockquote|h[1-6])[\s/>]/iu;
// An attribute without a value is far likelier prose than markup
// (`if x <p and y> 1`), so a tag takes only `name=value` attributes.
const VALUED_ATTRIBUTE = String.raw`\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>\x60]+)`;
const VALUED_ATTRIBUTES_RE = new RegExp(
  String.raw`^<\/?[a-z0-9]+(?:${VALUED_ATTRIBUTE})*\s*\/?>$`,
  'iu',
);
// A `<code>` element's tags; its body is source text, so it becomes a code
// span before inline parsing reads it.
const CODE_OPEN_RE = new RegExp(
  String.raw`<code(?:${VALUED_ATTRIBUTE})*\s*>`,
  'iuy',
);
const CODE_CLOSE_RE = /<\/code\s*>/giu;

const ENTITY_RE = /&(?:#x?[0-9a-f]+|[a-z][a-z0-9]*);/giu;

/** A `<code>` element's body as a backtick code span, its fence longer than
 *  any run inside. A code span prints its text as written, so the body's
 *  character references (`Vec&lt;T&gt;`) are decoded here, with `decode`. */
function codeSpan(html: string, decode: (entity: string) => string): string {
  if (html.trim() === '') return '';
  const body = html.replaceAll(ENTITY_RE, decode);
  const longest = Math.max(
    0,
    ...(body.match(/\x60+/gu) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(longest + 1);
  const pad = body.startsWith('`') || body.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${body}${pad}${fence}`;
}

/** `content` with each `<code>` element as a code span, and backtick code
 *  spans left as they are. One pass from the left: each run's partner and
 *  each closing tag are found once, so unmatched openers in a truncated
 *  reply cost nothing extra. */
function codeElementsAsSpans(
  content: string,
  decode: (entity: string) => string,
): string {
  const runs = Array.from(content.matchAll(/\x60+/gu), (m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  // The next run of the same length closes a backtick code span.
  type Run = (typeof runs)[number];
  const partner = new Map<Run, Run>();
  const nextOfLength = new Map<number, Run>();
  for (const opener of runs.toReversed()) {
    const length = opener.end - opener.start;
    const next = nextOfLength.get(length);
    if (next) partner.set(opener, next);
    nextOfLength.set(length, opener);
  }
  const closers = Array.from(content.matchAll(CODE_CLOSE_RE), (m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
  const pieces: string[] = [];
  let copied = 0;
  let run = 0;
  let closer = 0;
  let index = 0;
  while (index < content.length) {
    const char = content[index];
    if (char === '`') {
      let opener = Arr.getUnsafe(runs, run);
      while (opener.start < index) opener = Arr.getUnsafe(runs, ++run);
      index = (partner.get(opener) ?? opener).end;
      continue;
    }
    if (char === '<') {
      CODE_OPEN_RE.lastIndex = index;
      const open = CODE_OPEN_RE.exec(content);
      if (open !== null) {
        const bodyStart = index + open[0].length;
        let close = closers[closer];
        while (close && close.start < bodyStart) close = closers[++closer];
        if (!close) break;
        pieces.push(
          content.slice(copied, index),
          codeSpan(content.slice(bodyStart, close.start), decode),
        );
        copied = index = close.end;
        continue;
      }
    }
    index++;
  }
  if (copied === 0) return content;
  pieces.push(content.slice(copied));
  return pieces.join('');
}

/** Core rule, before `inline`: each `<code>` element in an inline's source
 *  becomes a code span, so its body (`[label](target)`, `a\_b`) prints as
 *  written instead of being parsed as markdown. */
function codeElementsToSpans(state: StateCore): void {
  for (const token of state.tokens) {
    if (token.type !== 'inline' || !/<code/iu.test(token.content)) continue;
    token.content = codeElementsAsSpans(
      token.content,
      state.md.utils.unescapeAll,
    );
  }
}

interface HtmlTag {
  readonly name: string;
  readonly closing: boolean;
}

function knownHtmlTag(token: Token): HtmlTag | undefined {
  if (token.type !== 'html_inline') return undefined;
  const [, slash, name] = KNOWN_HTML_TAG_RE.exec(token.content) ?? [];
  if (name === undefined || !VALUED_ATTRIBUTES_RE.test(token.content))
    return undefined;
  const tag = { name: name.toLowerCase(), closing: slash === '/' };
  return tag.name === 'br' && tag.closing ? undefined : tag;
}

const isBreakTag = (tag: HtmlTag): boolean =>
  tag.name === 'br' || tag.name === 'p' || tag.name === 'div';

const isBlockContainer = (tag: HtmlTag): boolean =>
  tag.name === 'blockquote' || tag.name.startsWith('h');

/** `<strong>`, `<em>` and their synonyms style a run only between a matched
 *  pair in one inline; the result maps each paired index to its partner's.
 *  Breaks (`<br>`, `<p>`, `<div>`) need no partner, and `<blockquote>` and
 *  `<h1>`–`<h6>` pair across paragraphs (`pairBlockContainers`). */
function pairHtmlTags(
  tags: readonly (HtmlTag | undefined)[],
): Map<number, number> {
  const partner = new Map<number, number>();
  const open: number[] = [];
  for (const [index, tag] of tags.entries()) {
    if (tag === undefined || isBreakTag(tag) || isBlockContainer(tag)) continue;
    if (!tag.closing) {
      open.push(index);
      continue;
    }
    const at = open.findLastIndex((i) => tags[i]?.name === tag.name);
    const opener = open[at];
    if (opener === undefined) continue;
    partner.set(opener, index).set(index, opener);
    // Openers inside the closed pair stay unmatched, so pairs always nest.
    open.length = at;
  }
  return partner;
}

const HTML_INLINE_STYLE: Readonly<
  Record<string, { readonly type: string; readonly markup: string }>
> = Object.freeze({
  strong: { type: 'strong', markup: '**' },
  b: { type: 'strong', markup: '**' },
  em: { type: 'em', markup: '_' },
  i: { type: 'em', markup: '_' },
});

/** The `<blockquote>` and `<h1>`–`<h6>` tags that pair up across the
 *  document's paragraphs, an opener with the next closer of its name at the
 *  same block level, so a quote or heading whose body holds blank lines still
 *  covers every paragraph in it. */
function pairBlockContainers(tokens: readonly Token[]): Set<Token> {
  const paired = new Set<Token>();
  const open: {
    readonly token: Token;
    readonly name: string;
    readonly level: number;
  }[] = [];
  for (const [index, token] of tokens.entries()) {
    const before = tokens[index - 1];
    if (token.type !== 'inline' || before?.type !== 'paragraph_open') continue;
    for (const child of token.children ?? []) {
      const tag = knownHtmlTag(child);
      if (tag === undefined || !isBlockContainer(tag)) continue;
      if (!tag.closing) {
        open.push({ token: child, name: tag.name, level: before.level });
        continue;
      }
      const at = open.findLastIndex(
        (entry) => entry.name === tag.name && entry.level === before.level,
      );
      const opener = open[at];
      if (!opener) continue;
      paired.add(opener.token).add(child);
      open.length = at;
    }
  }
  return paired;
}

/** An inline's children with each known tag replaced by the markdown token
 *  it means. Block tags (`<p>`, `<div>`, a paired `<blockquote>` or `<h1>`)
 *  come back as the tag itself when `blocks` is set, for the caller to split
 *  the paragraph at; elsewhere (a table cell, a heading) they stay text. */
function convertHtmlTags(
  state: StateCore,
  children: readonly Token[],
  blocks: boolean,
  containers: ReadonlySet<Token>,
): (Token | HtmlTag)[] {
  const tags = children.map(knownHtmlTag);
  const partner = pairHtmlTags(tags);
  const out: (Token | HtmlTag)[] = [];
  for (const [index, child] of children.entries()) {
    const tag = tags[index];
    const style = partner.has(index) && tag && HTML_INLINE_STYLE[tag.name];
    if (tag === undefined) {
      out.push(child);
    } else if (tag.name === 'br') {
      out.push(new state.Token('hardbreak', 'br', 0));
    } else if (isBreakTag(tag) || containers.has(child)) {
      out.push(blocks ? tag : child);
    } else if (!style) {
      out.push(child);
    } else {
      const token = new state.Token(
        `${style.type}_${tag.closing ? 'close' : 'open'}`,
        style.type,
        tag.closing ? -1 : 1,
      );
      token.markup = style.markup;
      out.push(token);
    }
  }
  return out;
}

const isBlankInline = (token: Token): boolean =>
  token.type === 'softbreak' ||
  (token.type === 'text' && token.content.trim() === '');

/** A paragraph split at its block tags into the paragraph, heading and
 *  blockquote tokens markdown would have parsed, starting inside `heading`
 *  when an earlier paragraph opened one; the heading still open at its end
 *  comes back with the blocks. Line breaks and spaces at the edges of each
 *  piece go, and an empty piece makes no block. */
function splitParagraphAtHtml(
  state: StateCore,
  items: readonly (Token | HtmlTag)[],
  hidden: boolean,
  openHeading: string | undefined,
): { readonly blocks: Token[]; readonly heading: string | undefined } {
  const out: Token[] = [];
  let piece: Token[] = [];
  let heading = openHeading;
  const flush = (): void => {
    const start = piece.findIndex((token) => !isBlankInline(token));
    const end = piece.findLastIndex((token) => !isBlankInline(token));
    const children = piece.slice(start, end + 1);
    piece = [];
    const [first] = children;
    const last = children.at(-1);
    if (!first || !last) return;
    if (first.type === 'text') first.content = first.content.trimStart();
    if (last.type === 'text') last.content = last.content.trimEnd();
    const kind = heading === undefined ? 'paragraph' : 'heading';
    const tag = heading ?? 'p';
    const open = new state.Token(`${kind}_open`, tag, 1);
    const inline = new state.Token('inline', '', 0);
    const close = new state.Token(`${kind}_close`, tag, -1);
    open.hidden = hidden && heading === undefined;
    close.hidden = open.hidden;
    inline.children = children;
    out.push(open, inline, close);
  };
  for (const item of items) {
    if (item instanceof state.Token) {
      piece.push(item);
      continue;
    }
    flush();
    if (item.name === 'blockquote') {
      const type = item.closing ? 'blockquote_close' : 'blockquote_open';
      out.push(new state.Token(type, 'blockquote', item.closing ? -1 : 1));
    } else if (item.name.startsWith('h')) {
      heading = item.closing ? undefined : item.name;
    }
  }
  flush();
  return { blocks: out, heading };
}

/** Core rule: each known HTML tag becomes the markdown token it means, so the
 *  ANSI rules render `<strong>` as they render `**`. `html_block` is off, so
 *  a tag on a line of its own arrives inside its paragraph too. */
function applyHtmlTags(state: StateCore): void {
  const out: Token[] = [];
  const { tokens } = state;
  const containers = pairBlockContainers(tokens);
  // The heading a paired `<h2>` opened in an earlier paragraph, which every
  // paragraph up to its `</h2>` belongs to.
  let heading: string | undefined;
  for (let index = 0, token = tokens[0]; token; token = tokens[++index]) {
    const children = token.children ?? [];
    const before = tokens[index - 1];
    const paragraph =
      token.type === 'inline' && before?.type === 'paragraph_open'
        ? before
        : undefined;
    const hasHtml = children.some((child) => child.type === 'html_inline');
    if (!hasHtml && (paragraph === undefined || heading === undefined)) {
      out.push(token);
      continue;
    }
    const items = hasHtml
      ? convertHtmlTags(state, children, paragraph !== undefined, containers)
      : children;
    const inline = items.filter((item) => item instanceof state.Token);
    if (
      paragraph === undefined ||
      (heading === undefined && inline.length === items.length)
    ) {
      token.children = inline;
      out.push(token);
      continue;
    }
    // The paragraph's open and close tokens give way to the split's blocks.
    const split = splitParagraphAtHtml(state, items, paragraph.hidden, heading);
    out.pop();
    out.push(...split.blocks);
    heading = split.heading;
    index += 1;
  }
  state.tokens = out;
}

function configureAnsi(
  md: MarkdownItInstance,
  width: () => number,
  style: AnsiMarkdownStyle,
): void {
  md.set({ html: true });
  md.block.ruler.disable('html_block');
  md.core.ruler.before('inline', 'terminal_code_html', codeElementsToSpans);
  md.core.ruler.push('terminal_html', applyHtmlTags);
  const r = md.renderer.rules;
  let quoteDepth = 0;
  // The level of the heading being printed; 0 outside one.
  let headingLevel = 0;
  let listDepth = 0;
  let linkHref: string | undefined;
  let linkText = '';

  const quotePrefix = (): string =>
    quoteDepth > 0 ? style.dim(QUOTE_BAR.repeat(quoteDepth)) : '';

  const quoteBlockStart = (
    tokens: Parameters<RendererRule>[0],
    idx: number,
  ): string => {
    if (quoteDepth === 0 || tokens[idx - 1]?.type === 'blockquote_open')
      return '';
    return quotePrefix();
  };

  const withQuoteGutter = (
    tokens: Parameters<RendererRule>[0],
    idx: number,
    body: string,
  ): string => {
    if (quoteDepth === 0) return body;
    return `${quoteBlockStart(tokens, idx)}${body.replaceAll(
      '\n',
      `\n${quotePrefix()}`,
    )}`;
  };

  // Styled sessions keep the tested no-visible-markers look (level is carried
  // by styling in `styleHeadingText`). Without color there is no styling left
  // at all — a heading would render as a plain paragraph — so the `#` markers
  // are re-emitted as the only structure cue a bare terminal can show.
  r.heading_open = (tokens, idx) => {
    headingLevel = Number(tokens[idx]?.tag.slice(1)) || 1;
    const gutter = quoteDepth === 0 ? '\n' : quoteBlockStart(tokens, idx);
    return style.enabled ? gutter : `${gutter}${'#'.repeat(headingLevel)} `;
  };
  r.heading_close = () => {
    headingLevel = 0;
    return '\n';
  };

  r.paragraph_open = (tokens, idx) => {
    if (quoteDepth === 0) return '';
    // markdown-it fires custom rules even for `hidden` paragraph tokens
    // (only the default `renderToken` short-circuits on hidden). Tight
    // lists inside blockquotes (`> - a\n> - b`) emit such hidden
    // paragraphs right after `list_item_open` — re-prefixing here would
    // inject the gutter after the bullet marker. The bullet rule already
    // sits inside the blockquote run, so the gutter is intact.
    if (tokens[idx]?.hidden) return '';
    const prev = tokens[idx - 1]?.type;
    if (prev === 'blockquote_open' || prev === 'list_item_open') return '';
    return quotePrefix();
  };
  r.paragraph_close = (tokens, idx) => {
    if (tokens[idx]?.hidden) return '\n';
    if (tokens[idx + 1]?.type === 'blockquote_close') return '\n';
    return quoteDepth > 0 ? `\n${quotePrefix()}\n` : '\n\n';
  };

  r.strong_open = () => style.sgr(1);
  r.strong_close = () => style.sgr(22);
  r.em_open = () => style.sgr(3);
  r.em_close = () => style.sgr(23);
  r.s_open = () => style.sgr(9);
  r.s_close = () => style.sgr(29);

  // One rank per level instead of a single uniform heading look: h1 adds an
  // underline, h2 keeps the classic bold cyan, h3+ steps down to plain bold —
  // otherwise `#` and `####` are visually the same heading.
  const styleHeadingText = (text: string): string => {
    if (headingLevel === 0) return text;
    if (headingLevel === 1)
      return style.underline(style.bold(style.cyan(text)));
    if (headingLevel === 2) return style.bold(style.cyan(text));
    return style.bold(text);
  };

  r.code_inline = (tokens, idx) => {
    const content = tokens[idx]?.content ?? '';
    // Its color marks code; a terminal without color keeps the backticks.
    const code = style.enabled ? content : `\`${content}\``;
    return headingLevel > 0 ? styleHeadingText(code) : style.cyan(code);
  };
  r.fence = (tokens, idx) => {
    const token = tokens[idx];
    if (!token) return '';
    const langName = token.info.trim().split(/\s+/)[0] ?? '';
    const body = md.options.highlight
      ? md.options.highlight(token.content, langName, '')
      : null;
    return `${withQuoteGutter(
      tokens,
      idx,
      body || style.gray(token.content.replace(/\n+$/, '')),
    )}\n\n`;
  };
  r.code_block = (tokens, idx) =>
    `${withQuoteGutter(
      tokens,
      idx,
      style.gray(tokens[idx]?.content.replace(/\n+$/, '') ?? ''),
    )}\n\n`;

  const listOpen = (): string => {
    listDepth += 1;
    return '';
  };
  const listClose = (): string => {
    listDepth = Math.max(0, listDepth - 1);
    return '';
  };
  r.bullet_list_open = listOpen;
  r.bullet_list_close = listClose;
  r.ordered_list_open = listOpen;
  r.ordered_list_close = listClose;
  // The first item in a list inherits the blockquote gutter from
  // `blockquote_open`; continuation items follow a `list_item_close → \n`
  // and need the gutter re-injected so the second bullet doesn't render
  // at column 0. Indent scales with `listDepth` so nested items sit under
  // their parent instead of flattening to one level.
  r.list_item_open = (tokens, idx) => {
    const token = tokens[idx];
    const marker = token?.info
      ? `${token.info}${token.markup || '.'}`
      : LIST_BULLET;
    const prev = tokens[idx - 1]?.type;
    const fresh = prev === 'bullet_list_open' || prev === 'ordered_list_open';
    const indent = '  '.repeat(Math.max(1, listDepth));
    return `${fresh ? '' : quotePrefix()}${indent}${style.dim(marker)} `;
  };
  r.list_item_close = () => '';

  r.blockquote_open = (tokens, idx) => {
    quoteDepth += 1;
    return tokens[idx - 1]?.type === 'blockquote_open'
      ? style.dim(QUOTE_BAR)
      : quotePrefix();
  };
  r.blockquote_close = () => {
    quoteDepth = Math.max(0, quoteDepth - 1);
    return '\n';
  };

  r.hr = (tokens, idx) =>
    `${quoteBlockStart(tokens, idx)}${style.dim(
      RULE.repeat(Num.clamp(width(), { minimum: 1, maximum: 40 })),
    )}\n`;

  // Emit raw SGR codes so the styling stays open across the link body. The
  // bracket characters are part of the styled run; if we styled `[` alone
  // here the close-code would land immediately and the link text would render
  // unstyled. Bright blue (94), not blue (34): non-bright
  // ANSI blue is near-unreadable on stock dark palettes (~2.3:1 on xterm
  // black). Print the destination beside the label so it can always be
  // copied. Autolinks already show the address.
  r.link_open = (tokens, idx) => {
    const token = tokens[idx];
    // Autolinks and linkified bare domains already show their destination as
    // the link text; only explicit `[text](url)` needs the url appended.
    const auto = token?.markup === 'linkify' || token?.info === 'auto';
    const href = token?.attrGet('href');
    linkHref = auto || href == null ? undefined : String(href);
    linkText = '';
    return `${style.sgr(4)}${style.sgr(94)}[`;
  };
  r.link_close = () => {
    const href = linkHref;
    linkHref = undefined;
    const suffix =
      href && href !== linkText ? ` ${style.dim(`(${href})`)}` : '';
    return `]${style.sgr(39)}${style.sgr(24)}${suffix}`;
  };

  r.softbreak = () => `\n${quotePrefix()}`;
  r.hardbreak = () => `\n${quotePrefix()}`;

  // markdown-it default `text` rule escapes HTML; we want raw text.
  r.text = (tokens, idx) => {
    const content = tokens[idx]?.content ?? '';
    if (linkHref !== undefined) linkText += content;
    return styleHeadingText(content);
  };
  // A tag `applyHtmlTags` did not convert prints as the text it is.
  r.html_inline = r.text;
  r.image = (tokens, idx) =>
    style.dim(`[image: ${tokens[idx]?.content ?? ''}]`);

  // The table-family tokens (table_open … table_close) have no ANSI rules, so
  // we collapse each table's token range into a single pre-rendered
  // `ansi_table` token before the default render loop runs — otherwise the
  // in-cell `inline` tokens would stream into the output and the table tags
  // would fall through to markdown-it's default HTML renderer.
  r.ansi_table = (tokens, idx) => {
    // A tight list ends its last item without a blank line; a loose one's
    // paragraph has already written it.
    const afterTightList =
      tokens[idx - 1]?.type.endsWith('_list_close') &&
      tokens.slice(0, idx).findLast(({ type }) => type === 'paragraph_close')
        ?.hidden;
    return `${afterTightList ? '\n' : ''}${withQuoteGutter(tokens, idx, tokens[idx]?.content ?? '')}\n\n`;
  };

  const renderInline = md.renderer.renderInline.bind(md.renderer);
  const render = md.renderer.render.bind(md.renderer);
  md.renderer.render = (tokens, options, env) => {
    quoteDepth = 0;
    headingLevel = 0;
    listDepth = 0;
    linkHref = undefined;
    const collapsed: Token[] = [];
    // The table being collected, from its `table_open` to its `table_close`.
    // Every cell holds one inline, so `cells.length` is the open cell's column.
    let inTable = false;
    let head: string[] = [];
    let rows: string[][] = [];
    let aligns: ColumnAlign[] = [];
    let cells: string[] = [];
    let inHeader = false;
    // The blockquotes open around the token being read.
    let enclosingQuotes = 0;
    const pushTable = (): void => {
      const tableToken = new MarkdownIt.Token('ansi_table', '', 0);
      // The quote bars take their columns ahead of every row.
      tableToken.content = renderAnsiTable(
        head,
        rows,
        aligns,
        width() - stringWidth(QUOTE_BAR) * enclosingQuotes,
        style,
      );
      collapsed.push(tableToken);
    };
    for (const token of tokens) {
      if (!inTable) {
        if (token.type === 'table_open') {
          inTable = true;
          head = [];
          rows = [];
          aligns = [];
        } else {
          if (token.type === 'blockquote_open') enclosingQuotes += 1;
          if (token.type === 'blockquote_close') enclosingQuotes -= 1;
          collapsed.push(token);
        }
        continue;
      }
      switch (token.type) {
        case 'table_close':
          pushTable();
          inTable = false;
          break;
        case 'thead_open':
          inHeader = true;
          break;
        case 'thead_close':
          inHeader = false;
          break;
        case 'tr_open':
          cells = [];
          break;
        case 'tr_close':
          if (inHeader) head.push(...cells);
          else rows.push(cells);
          break;
        case 'th_open':
        case 'td_open': {
          const alignAttr = token.attrGet('style');
          if (inHeader)
            aligns[cells.length] = columnAlign(
              typeof alignAttr === 'string' ? alignAttr : null,
            );
          break;
        }
        case 'inline': {
          // Columns are sized to the text they show, so a cell's protected
          // LaTeX is restored before the table is laid out.
          const cell = renderInline(token.children ?? [], options, env);
          cells.push(latexRestorersOf(env)?.shown(cell) ?? cell);
          break;
        }
      }
    }
    // A table the token stream never closes still renders, up to its end.
    if (inTable) pushTable();
    return render(collapsed, options, env);
  };
}

/** The most recent line breaks and any text that can be wrapped again. */
export interface DisplayLines {
  readonly columns: number;
  readonly lines: readonly string[];
  readonly markdown?: {
    readonly source: string;
    readonly body: string;
  };
}

/** One ASCII sentence with no markup, email or internal dot can print
 *  directly. When it fits, there is nothing to wrap or cache. */
export function plainParagraphLine(
  source: string,
  columns: number,
): string | undefined {
  return source.length <= columns &&
    /^[a-zA-Z][a-zA-Z0-9 ,:;?!]*\.?$/.test(source)
    ? source.trimEnd()
    : undefined;
}

// A single line of words starting with a letter can only be a paragraph.
// Its punctuation can still form a bare link. Ask the configured linkifier
// before treating the paragraph as plain text.
const WORD_LINE =
  /^\p{Letter}[\p{Letter}\p{Number}\p{Mark}\p{Space_Separator}\p{Terminal_Punctuation}]*$/u;

// Made at the first layout, by when the color mode is set.
let processor: ReturnType<typeof createAnsiProcessor> | undefined;

/** Lay out a pane at its current width. The reader keeps the last layout
 *  with its row even after the bounded cache has evicted that source. */
export function renderAnsiMarkdown(
  source: string,
  columns: number,
  previous?: DisplayLines,
): DisplayLines {
  const line = plainParagraphLine(source, columns);
  if (line !== undefined) return { columns, lines: [line] };
  processor ??= createAnsiProcessor();
  return processor(source, columns, previous);
}

function createAnsiProcessor() {
  // Only horizontal rules and tables read the width during rendering.
  // A body that used it has to be rendered again when the pane changes size.
  let width: number;
  let fitted: boolean;
  const layoutWidth = () => {
    fitted = true;
    return width;
  };
  const style = ansiMarkdownStyle(isTuiColorEnabled());
  const renderer = createMarkdownRenderer({
    highlight: (code, lang) => highlightForTui(code, lang, style),
    configure: (md) => configureAnsi(md, layoutWidth, style),
  });
  const render = createMarkdownProcessor({
    renderer,
    // The CLI shows LaTeX refs as dim-underlined source (math rendering is
    // disabled), e.g. `\ref{sec:x}`.
    formatLatexReference: (refType, label) =>
      style.dim(style.underline(`\\${refType}{${label}}`)),
    // The CLI shows LaTeX source verbatim (math rendering is disabled), so
    // shield `$…$` / `$$…$$` / `\(…\)` / `\[…\]` spans and
    // `\begin{env}…\end{env}` environments from markdown-it, which would
    // otherwise strip `\(`→`(`, `\;`→`;` and eat `_{…}` subscripts.
    protectLatexMath: true,
  });
  const cache = new LRUCache<string, DisplayLines>(MARKDOWN_CACHE_LIMITS);
  return (
    source: string,
    columns: number,
    previous?: DisplayLines,
  ): DisplayLines => {
    const cached = cache.get(source);
    if (cached?.columns === columns) return cached;
    let markdown = cached?.markdown ?? previous?.markdown;
    fitted = false;
    if (markdown?.source !== source) {
      width = columns;
      const paragraph = WORD_LINE.test(source)
        ? renderer.utils.asciiTrim(source)
        : undefined;
      const body =
        paragraph !== undefined && !renderer.linkify.test(paragraph)
          ? paragraph
          : render(source);
      markdown = { source, body };
    }
    const wrapped = wrapAnsiToWidth(markdown.body, columns, true).trimEnd();
    const result = {
      columns,
      lines: wrapped.split('\n'),
      markdown: fitted ? undefined : markdown,
    };
    if (wrapped) {
      cache.set(source, result, {
        size:
          source.length + wrapped.length + (result.markdown?.body.length ?? 0),
      });
    }
    return result;
  };
}
