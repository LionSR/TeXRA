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
  return content.replaceAll(
    COMMENT_PATTERN,
    (_match, url: string | undefined) => url ?? '',
  );
}

/**
 * Whether the text at `index` of `content` is inside a comment, by the rule
 * {@link stripLatexComments} removes one by. For a reader that reports
 * where something is in the source, which stripped text no longer says.
 */
export function isInLatexComment(content: string, index: number): boolean {
  const lineStart = content.lastIndexOf('\n', index - 1) + 1;
  // A comment starts on the line it is on, so the lines above say nothing.
  for (const match of content.slice(lineStart).matchAll(COMMENT_PATTERN)) {
    const start = lineStart + match.index;
    if (start > index) return false;
    // A URL argument is kept whole, so a `%` inside it starts no comment.
    if (match[1] === undefined) return true;
  }
  return false;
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
