// The `beg_end` environment probe: a tiny markdown-it block probe that records
// exactly where texmath's `beg_end` rule would open an environment, plus the
// shielding pass that swaps each recorded environment for placeholders.

// Third-party imports
import { Array as Arr, identity } from 'effect';
import MarkdownIt, { type StateBlock } from 'markdown-it';

// Local imports - markdown pipeline
import { MARKDOWN_PARSER_OPTIONS } from './createMarkdownRenderer';
import {
  DISPLAY_MATH_SPAN_PATTERNS,
  holdPlaceholder,
} from './latexPlaceholders';

interface BegEndEnvironmentMatch {
  readonly start: number;
  readonly end: number;
  readonly startLine: number;
  readonly endLine: number;
  readonly lineContentStarts: readonly number[];
}

interface SourceRange {
  readonly start: number;
  readonly end: number;
}

export interface BegEndEnvironmentProbe {
  collect(content: string): readonly BegEndEnvironmentMatch[];
}

// Binary search over `items` in non-decreasing `valueOf` order: the first index
// whose value is strictly greater than `target` (== the count of entries <=
// target).
function upperBoundIndex<Item>(
  items: readonly Item[],
  target: number,
  valueOf: (item: Item) => number,
): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (valueOf(Arr.getUnsafe(items, mid)) <= target) low = mid + 1;
    else high = mid;
  }
  return low;
}

// A tiny markdown-it block probe that records exactly where texmath's
// `beg_end` rule would open an environment: a faithful container/fence-aware
// replacement for the source-level regex. It runs inside markdown-it's block
// parser, so it inherits bMarks/tShift, container prefix stripping, lazy list
// continuations, and fence consumption for free, and installs the same
// paragraph-interruption rule the webview's texmath plugin uses (what lets
// `10. Formula:\n    \begin{align}` open an environment on the indented
// continuation line). The probe returns true to consume a match but pushes no
// token, so the recorded match set follows texmath's parse exactly.
export function createBegEndEnvironmentProbe(): BegEndEnvironmentProbe {
  const probe = new MarkdownIt({ ...MARKDOWN_PARSER_OPTIONS });
  // The probe only needs block boundaries. Leave inline parsing, links
  // and typography to the renderer that will actually use them.
  probe.core.ruler.enableOnly(['normalize', 'block']);
  const beginEnvPattern = /\\begin\{([a-z]+)\}/y;
  let active:
    | {
        readonly matches: BegEndEnvironmentMatch[];
        readonly closersByEnv: ReadonlyMap<string, readonly number[]>;
        readonly excludedRanges: readonly SourceRange[];
      }
    | undefined;

  const rule = (
    state: StateBlock,
    startLine: number,
    _endLine: number,
    silent: boolean,
  ): boolean => {
    if (!active) return false;
    const contentStart = (line: number) =>
      Arr.getUnsafe(state.bMarks, line) + Arr.getUnsafe(state.tShift, line);
    const pos = contentStart(startLine);
    const source = state.src;
    if (source.charCodeAt(pos) !== 0x5c) return false;
    beginEnvPattern.lastIndex = pos;
    const name = beginEnvPattern.exec(source)?.[1];
    if (name === undefined) return false;
    const { closersByEnv, excludedRanges, matches } = active;
    const after = upperBoundIndex(excludedRanges, pos, ({ start }) => start);
    const range = excludedRanges[after - 1];
    if (range && pos < range.end) return false;

    const openEnd = beginEnvPattern.lastIndex;
    const closers = closersByEnv.get(name);
    if (closers === undefined) return false;
    const closeStart = closers[upperBoundIndex(closers, openEnd, identity)];
    if (closeStart === undefined) return false;
    const closeEnd = closeStart + 4 + name.length + 2; // \end{name}
    // Last line whose block starts at or before the closer (bMarks[0] is 0).
    const closerLine = upperBoundIndex(state.bMarks, closeStart, identity) - 1;
    if (silent) return true;

    const lineContentStarts: number[] = [];
    for (let line = startLine; line <= closerLine; line++) {
      lineContentStarts.push(contentStart(line));
    }
    matches.push({
      start: pos,
      end: closeEnd,
      startLine,
      endLine: closerLine,
      lineContentStarts,
    });
    state.line = closerLine + 1;
    return true;
  };

  probe.block.ruler.before('fence', 'texra_beg_end_probe', rule, {});
  probe.block.ruler.before('paragraph', 'texra_beg_end_probe_interrupt', rule, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  return {
    collect(content: string): readonly BegEndEnvironmentMatch[] {
      const matches: BegEndEnvironmentMatch[] = [];
      // Most messages have no environment delimiters; skip both markdown
      // parses entirely in that case.
      if (!content.includes('\\begin{') || !content.includes('\\end{')) {
        return matches;
      }

      // Cheap compatibility precheck: only pay for a markdown parse when at
      // least one lowercase opener name also has a lowercase closer.
      const openerNames = new Set(
        Array.from(
          content.matchAll(/\\begin\{([a-z]+)\}/g),
          ([, name]) => name,
        ),
      );
      if (openerNames.size === 0) return matches;

      const closersByEnv = new Map<string, number[]>();
      for (const closer of content.matchAll(/\\end\{([a-z]+)\}/g)) {
        const [, name] = closer;
        if (name === undefined || !openerNames.has(name)) continue;
        const positions = closersByEnv.get(name);
        if (positions) positions.push(closer.index);
        else closersByEnv.set(name, [closer.index]);
      }
      if (closersByEnv.size === 0) return matches;

      active = {
        matches,
        closersByEnv,
        excludedRanges: findDisplayMathRanges(content),
      };
      try {
        probe.parse(content, {});
      } finally {
        active = undefined;
      }

      // An environment can hide a fence. Only parse again without the
      // probe if both a match and a possible fence were present.
      if (
        matches.length === 0 ||
        (!content.includes('```') && !content.includes('~~~'))
      )
        return matches;
      const fenceTokens = probe.parse(content, {});
      const fenceRanges: Array<readonly [number, number]> = [];
      for (const token of fenceTokens) {
        if (token.type === 'fence' && token.map !== null) {
          fenceRanges.push([token.map[0], token.map[1]]);
        }
      }

      // Keep the earlier deliberate fence-decline: texmath would match across
      // a fenced-code boundary, but shielding that would swallow the fence and
      // its prose into a math placeholder. Under-shield instead. This is the
      // one documented divergence from the webview's beg_end parse.
      return matches.filter(
        (match) =>
          !fenceRanges.some(
            ([start, end]) => match.startLine < end && match.endLine >= start,
          ),
      );
    },
  };
}

// Blockquote markers markdown-it will still need to see after an environment
// is shielded. The leading indentation before each `>` and the marker itself
// stay visible; any extra whitespace after the marker is list/continuation
// indent and is restored from the placeholder instead, matching the existing
// `\[…\]` blockquote-prefix behaviour.
function retainedBlockquotePrefix(prefix: string): string {
  return /^(?:(?:[ \t]*>[ \t]?))+/u.exec(prefix)?.[0] ?? '';
}

const LIST_MARKER_PREFIX_RE = /^(?:[ \t]*(?:[-+*]|\d+[.)])[ \t]+)/u;

function lineBoundaries(content: string): {
  readonly lineStarts: number[];
  readonly lineEnds: number[];
} {
  const lineStarts = [0];
  const lineEnds: number[] = [];
  for (let index = 0; index < content.length; index++) {
    if (content.charCodeAt(index) === 10) {
      lineEnds.push(index);
      lineStarts.push(index + 1);
    }
  }
  lineEnds.push(content.length);
  return { lineStarts, lineEnds };
}

export function applyEnvironmentShields(
  content: string,
  matches: readonly BegEndEnvironmentMatch[],
  tag: string,
  items: string[],
): string {
  if (matches.length === 0) return content;
  const { lineStarts, lineEnds } = lineBoundaries(content);
  const sorted = matches.toSorted((a, b) => a.start - b.start);
  const pieces: string[] = [];
  let copiedUntil = 0;
  for (const match of sorted) {
    if (match.start < copiedUntil) continue;
    pieces.push(content.slice(copiedUntil, lineStarts[match.startLine]));
    for (const [offset, contentStart] of match.lineContentStarts.entries()) {
      const line = match.startLine + offset;
      const lineStart = lineStarts[line];
      const lineEnd = lineEnds[line];
      const fullPrefix = content.slice(lineStart, contentStart);
      const retained = retainedBlockquotePrefix(fullPrefix);
      const remainder = fullPrefix.slice(retained.length);
      const hasListMarker = LIST_MARKER_PREFIX_RE.test(remainder);
      // Keep list markers visible on the line; move extra blockquote-
      // continuation indent into the item so markdown-it does not strip it
      // when it builds the list-item paragraph content.
      const moveIndentIntoItem = retained.length > 0 && !hasListMarker;
      pieces.push(moveIndentIntoItem ? retained : fullPrefix);
      const isLast = line === match.endLine;
      const contentEnd = isLast ? match.end : lineEnd;
      const item =
        (moveIndentIntoItem ? remainder : '') +
        content.slice(contentStart, contentEnd);
      if (item.length > 0) {
        pieces.push(holdPlaceholder(items, tag, item));
      }
      if (!isLast) pieces.push(content.slice(lineEnd, lineStarts[line + 1]));
    }
    copiedUntil = match.end;
  }
  pieces.push(content.slice(copiedUntil));
  return pieces.join('');
}

// Display-math ranges texmath would consume before its `beg_end` block rule
// runs. The render/normalize shields apply these same display patterns after
// environment shielding, so an environment opener inside one of these ranges
// must not be shielded first.
function findDisplayMathRanges(content: string): SourceRange[] {
  const ranges: SourceRange[] = [];
  for (const pattern of DISPLAY_MATH_SPAN_PATTERNS) {
    for (const match of content.matchAll(pattern)) {
      const start = match.index;
      ranges.push({ start, end: start + match[0].length });
    }
  }
  return ranges.toSorted((a, b) => a.start - b.start);
}
