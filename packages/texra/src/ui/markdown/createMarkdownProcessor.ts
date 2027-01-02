// Each renderer caches its own final output. HTML and terminal text at
// different widths can all come from the same Markdown source.

// Third-party imports
import type { Env } from 'markdown-it';

// Local imports - shared text
import { escapeAttr, escapeText } from '@texra-ai/worldline/schemas';
import { normalizeLineEndings } from '@texra/shared/utils/lineEndings';

// Local imports - Markdown
import {
  createBegEndEnvironmentProbe,
  type BegEndEnvironmentProbe,
} from './begEndEnvironmentProbe';
import { protectLatexMath } from './latexMathShield';
import {
  holdPlaceholder,
  placeholderRestorer,
  selectPlaceholderTag,
} from './latexPlaceholders';

/** How a renderer puts back the LaTeX the processor set aside, before the
 *  processor restores the whole output. */
interface LatexRestorers {
  /** Everything set aside, as the output shows it. */
  readonly shown: (text: string) => string;
  /** Each reference as its source; undefined when none was set aside. */
  readonly referenceSources: ((text: string) => string) | undefined;
}

// Keyed by the `env` markdown-it hands each rule of a render, whose own
// fields are untyped.
const latexRestorers = new WeakMap<Env, LatexRestorers>();

/** The restorers of the render `env` belongs to; undefined when the
 *  processor set nothing aside. */
export const latexRestorersOf = (
  env: Env | undefined,
): LatexRestorers | undefined => env && latexRestorers.get(env);

/** Each renderer keys its output by the complete source. The character
 *  budget includes both the source and the rendered text. */
export const MARKDOWN_CACHE_LIMITS = Object.freeze({
  max: 2000,
  maxSize: 2_000_000,
  maxEntrySize: 200_000,
});

type LatexReferenceFormatter = (refType: string, label: string) => string;

interface MarkdownProcessorConfig {
  /** Renders a source as consecutive pieces of its output. What was set
   *  aside is put back in each piece on its own. */
  readonly render: (source: string, env: Env) => readonly string[];
  /**
   * What stands for a `\ref{…}` / `\cref{…}` / `\eqref{…}` in the output. The
   * CLI gives a dim ANSI underline; the default is a clickable span.
   */
  readonly formatLatexReference?: LatexReferenceFormatter;
  /**
   * When true, shield LaTeX math from markdown-it so it reaches the renderer
   * verbatim. Without a math plugin, markdown-it treats the body of `$…$` /
   * `$$…$$` / `\(…\)` / `\[…\]` spans and `\begin{env}…\end{env}` environments
   * as ordinary markdown and corrupts it two ways: its CommonMark escape rule
   * strips the backslash before escapable punctuation (`\(`→`(`, `\;`→`;`,
   * `\{`→`{`, `\,`→`,`), and its emphasis rule eats `_{…}` subscripts
   * (`a_{i}b_{j}` → `a<em>i</em>b_{j}`). We protect the whole span, plus a
   * safety net for stray spacing/brace macros (`\,` `\;` `\:` `\!` `\(` `\)`
   * `\[` `\]` `\{` `\}`) outside any span.
   *
   * Enabled by the CLI host, which deliberately shows LaTeX *source* verbatim
   * (terminal math rendering is disabled). The webview / HTML-export leave this
   * off: their KaTeX/texmath pipeline consumes the math and must see it raw.
   * `\$` `\#` `\&` `\%` `\_` `\*` are never protected — they carry genuine
   * markdown-escape meaning.
   */
  readonly protectLatexMath?: boolean;
}

type MarkdownProcessor = (content: string) => readonly string[];

function defaultFormatLatexReference(refType: string, label: string): string {
  // `\cref{a,b}` names several labels; a click opens the first.
  const safeAttrLabel = escapeAttr(label.replace(/,.*/s, '').trim());
  const safeTextLabel = escapeText(label);
  return `<span class="latex-ref clickable-link" data-label="${safeAttrLabel}" role="button" tabindex="0">\\${refType}{${safeTextLabel}}</span>`;
}

/** Sets each `\ref`-like command aside as the markup `format` gives it.
 *  `restoreSource` puts the command itself back, for text a math engine
 *  typesets: markup means nothing to it. */
function protectLatexReferences(
  content: string,
  format: LatexReferenceFormatter,
): {
  content: string;
  restore: (value: string) => string;
  restoreSource: ((value: string) => string) | undefined;
} {
  const formatted: string[] = [];
  const sources: string[] = [];
  const tag = selectPlaceholderTag(content, 'LATEX-REF');
  return {
    content: content.replaceAll(
      /\\(ref|cref|eqref)\{([^}]+)\}/g,
      (match, refType: string, label: string) => {
        sources.push(match);
        return holdPlaceholder(formatted, tag, format(refType, label));
      },
    ),
    restore: placeholderRestorer(tag, formatted),
    // The HTML renderer only walks the token tree to restore references
    // when at least one command was set aside.
    restoreSource: sources.length
      ? placeholderRestorer(tag, sources)
      : undefined,
  };
}

export function createMarkdownProcessor(
  config: MarkdownProcessorConfig,
): MarkdownProcessor {
  const format = config.formatLatexReference ?? defaultFormatLatexReference;
  let environmentProbe: BegEndEnvironmentProbe | undefined;

  return (content) => {
    // The CLI shield records offsets against the string markdown-it parses.
    // markdown-it core normalizes CRLF / bare CR to LF before block rules run,
    // so normalize once here and let the whole render pipeline operate on LF.
    const source = config.protectLatexMath
      ? normalizeLineEndings(content)
      : content;
    if (
      !source.includes('\\') &&
      !(config.protectLatexMath && source.includes('$'))
    )
      return config.render(source, {});

    // Protect references before math; restore in reverse, so a reference
    // placeholder revealed inside a restored span is still formatted.
    const references = protectLatexReferences(source, format);
    const math = config.protectLatexMath
      ? protectLatexMath(
          references.content,
          (environmentProbe ??= createBegEndEnvironmentProbe()),
        )
      : undefined;
    const shown = (value: string): string =>
      references.restore(math ? math.restore(value) : value);

    const env: Env = {};
    latexRestorers.set(env, {
      shown,
      referenceSources: references.restoreSource,
    });
    return config.render(math?.content ?? references.content, env).map(shown);
  };
}
