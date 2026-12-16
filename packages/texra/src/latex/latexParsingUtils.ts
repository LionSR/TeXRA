/**
 * LaTeX content parsing: comment stripping, and the packages and class a
 * document loads.
 */

import { Effect, FileSystem } from 'effect';

import { readNormalizedFile } from '@texra-ai/worldline/node';

/**
 * A comment, or a URL argument to keep whole. A `%` starts a comment unless
 * an odd number of backslashes precedes it (`\%` is a percent sign, `\\%` a
 * line break and then a comment). Inside the argument of `\url`, `\path`,
 * `\nolinkurl` and the first argument of `\href`, a `%` is part of the URL.
 *
 * A comment runs through its line break and the indentation of the next
 * line, as TeX reads it: `micro%` above `scope` is `microscope`. Before a
 * blank line it stops at the line break, which is the blank line's paragraph
 * break to keep, and so it does right after a control word, whose name the
 * line break ends: joining `\alpha%` to `x` would make `\alphax`.
 */
const COMMENT_PATTERN =
  /(?<=(?<!\\)(?:\\\\)*)(?:(\\(?:url|nolinkurl|path|href)\s*\{[^{}\n]*\})|(?<=(?<!\\)(?:\\\\)*\\[A-Za-z@]+)%.*|%.*(?:\n[ \t]*(?=\S))?)/g;

/**
 * `content` with each LaTeX comment removed, so nothing commented out reads
 * as a figure, input, bibliography or picture the document uses, and what
 * remains compiles as the source does.
 */
export function stripLatexComments(content: string): string {
  if (!content.includes('%')) return content;
  return content.replaceAll(
    COMMENT_PATTERN,
    (_match, url: string | undefined) => url ?? '',
  );
}

/**
 * Positions of a scanner's matches in source order, omitting comments.
 * Read only as far as the last line the caller asks about. Matches on one
 * line share the same comment boundary, even when there is no comment.
 * Lines and UTF-16 columns are zero-based.
 */
export function* locateLatexMatches<T extends { index: number }>(
  source: string,
  matches: Iterable<T>,
) {
  let line = -1;
  let start = 0;
  let end = -1;
  let comment = Infinity;
  for (const match of matches) {
    if (match.index > end) {
      do {
        start = end + 1;
        const newline = source.indexOf('\n', start);
        end = newline === -1 ? Infinity : newline;
        line++;
      } while (match.index > end);

      comment = Infinity;
      const text = source.slice(start, end);
      if (text.includes('%')) {
        for (const token of text.matchAll(COMMENT_PATTERN)) {
          // A URL argument is kept whole, including any percent escapes.
          if (token[1] !== undefined) continue;
          comment = start + token.index;
          break;
        }
      }
    }
    if (match.index < comment) {
      yield { match, line, column: match.index - start };
    }
  }
}

/** The text of the LaTeX file at `absolutePath` without its comments. */
export const readUncommentedLatex = Effect.fn('latex.readUncommentedLatex')(
  function* (absolutePath: string) {
    const fs = yield* FileSystem.FileSystem;
    return stripLatexComments(yield* readNormalizedFile(fs, absolutePath));
  },
);

const USEPACKAGE_PATTERN =
  /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;

/** The packages `\usepackage` and `\RequirePackage` load in `content`,
 *  whatever options they take: each comma-separated name once, trimmed,
 *  empty entries skipped. */
export function loadedPackages(content: string): string[] {
  const names = new Set<string>();
  for (const match of content.matchAll(USEPACKAGE_PATTERN)) {
    for (const raw of match[1].split(',')) {
      const trimmed = raw.trim();
      if (trimmed) names.add(trimmed);
    }
  }
  return [...names];
}

const DOCUMENTCLASS_PATTERN = /\\documentclass\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/;

/** The class `\documentclass` names in `content`, whatever options it
 *  takes; `undefined` when there is none. */
export function documentClass(content: string): string | undefined {
  return DOCUMENTCLASS_PATTERN.exec(content)?.[1]?.trim();
}
