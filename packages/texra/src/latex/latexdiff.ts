/**
 * latexdiff: one run of the tool over a pair of documents, its `--flatten`
 * fallback, and the clean-up of the file it writes. A run writes the diff to
 * the path its caller names, or fails with a typed error the caller reports
 * in its own words: the tool wrote no diff ({@link LatexdiffFailed}), is not
 * installed (`ToolMissing`), or an input is no whole document
 * ({@link NoDocumentEnvironment}).
 */

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Schema, String as Str } from 'effect';

// Local imports
import { Settings } from '@texra-ai/worldline/plugins';
import { readNormalizedFile } from '@texra-ai/worldline/node';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { FileLocation } from '@texra-ai/worldline/schemas';
import { runTool, ToolRunFailed } from '@texra/utils/system/toolChecks';

// Local file imports
import { stripLatexComments } from './latexParsingUtils';
import {
  LATEXDIFF_CHANGES_ONLY_SETTING,
  LATEXDIFF_MATH_MARKUP_SETTING,
  LATEXDIFF_TIMEOUT_SETTING,
} from '@texra/shared/settings/latexdiffSettings';

/** A latexdiff attempt that wrote no diff: its run failed (`run`, whose
 *  message this restates with the attempt it was), or it exited cleanly with
 *  nothing on stdout. */
class LatexdiffFailed extends Schema.TaggedError<LatexdiffFailed>()(
  'LatexdiffFailed',
  { flatten: Schema.Boolean, run: Schema.optional(ToolRunFailed) },
) {
  override get message(): string {
    const variant = this.flatten ? '' : ' (without --flatten)';
    return this.run
      ? `${this.run.message}${variant}`
      : `latexdiff produced no output${variant}`;
  }
}

/** An input without `\begin{document}` and `\end{document}`: latexdiff has
 *  nothing to mark up. */
class NoDocumentEnvironment extends Schema.TaggedError<NoDocumentEnvironment>()(
  'NoDocumentEnvironment',
  { file: Schema.String },
) {
  override get message(): string {
    return `${this.file} has no document environment (\\begin{document} … \\end{document})`;
  }
}

const LATEXDIFF_PICTURE_ENVIRONMENTS =
  '(?:picture|tikzpicture|scope|DIFnomarkup)[\\w\\d*@]*';

const BIBLIOGRAPHY_ERROR_PATTERNS = [
  'bibtex',
  'Something went wrong in executing',
  'latex -draftmode',
  'Running bibtex to generate',
] as const;

/**
 * Every citation macro latexdiff is told about, natbib and biblatex alike, in
 * both lowercase and sentence-case (`\Citep`) spellings: a macro missing here
 * gets its keys marked up as prose.
 *
 * Sentence-case forms are generated, not listed: the ones no package defines
 * (`\Nocite`) are unknown `--exclude-textcmd` entries, which latexdiff
 * ignores.
 */
const CITATION_COMMAND_STEMS = [
  'cite',
  'citet',
  'citep',
  'citealp',
  'citealt',
  'citeauthor',
  'citeyear',
  'citeyearpar',
  'textcite',
  'parencite',
  'footcite',
  'autocite',
  'supercite',
  'smartcite',
  'nocite',
] as const;

const LATEX_CITATION_COMMANDS: readonly string[] = Object.freeze([
  ...CITATION_COMMAND_STEMS,
  ...CITATION_COMMAND_STEMS.map(Str.capitalize),
]);

/**
 * `--exclude-textcmd` argument: every citation macro, starred forms included,
 * whose argument latexdiff must leave alone instead of marking up as prose.
 */
const LATEXDIFF_CITATION_TEXT_COMMAND_EXCLUSIONS: readonly string[] =
  Object.freeze(LATEX_CITATION_COMMANDS.map((name) => `${name}\\*?`));

const LATEXDIFF_CHANGES_ONLY_SUBTYPE = 'ONLYCHANGEDPAGE';

/** The markup flags, from the workspace's two latexdiff settings. */
const markupFlags = Effect.fn('latexdiff.markupFlags')(function* (
  roots: WorkspaceRoots,
) {
  const mathMarkup = yield* Settings.get(roots, LATEXDIFF_MATH_MARKUP_SETTING);
  const changesOnly = yield* Settings.get(
    roots,
    LATEXDIFF_CHANGES_ONLY_SETTING,
  );
  return [
    '--graphics-markup=none',
    `--exclude-textcmd=${LATEXDIFF_CITATION_TEXT_COMMAND_EXCLUSIONS.join(',')}`,
    `--math-markup=${mathMarkup}`,
    ...(changesOnly ? [`--subtype=${LATEXDIFF_CHANGES_ONLY_SUBTYPE}`] : []),
  ];
});

const isBibliographyError = ({ run }: LatexdiffFailed): boolean =>
  run !== undefined &&
  run.timeoutMs === undefined &&
  BIBLIOGRAPHY_ERROR_PATTERNS.every((pattern) => run.stderr.includes(pattern));

/**
 * Run latexdiff with the arguments `args(true)` builds, and on a bibliography
 * failure again without `--flatten`. The subprocess is torn down by the
 * fiber's own interruption: `executeCommand` kills it from its finalizer.
 * Succeeds with the tool's stdout.
 */
const runWithFlattenFallback = Effect.fn('latexdiff.runWithFlattenFallback')(
  function* (
    args: (flatten: boolean) => readonly string[],
    roots: WorkspaceRoots,
    cwd: string | undefined,
  ) {
    // Read once, so the --flatten attempt and its retry share one deadline.
    const timeoutMs = yield* Settings.get(roots, LATEXDIFF_TIMEOUT_SETTING);
    const attempt = Effect.fn('latexdiff.attempt')(function* (
      flatten: boolean,
    ) {
      yield* Effect.logDebug(
        `Running latexdiff ${flatten ? 'with' : 'without'} --flatten`,
      );
      const stdout = yield* runTool('latexdiff', args(flatten), {
        timeout: timeoutMs,
        cwd,
      }).pipe(
        Effect.catchTag('ToolRunFailed', (run) =>
          Effect.fail(new LatexdiffFailed({ flatten, run })),
        ),
      );
      if (!stdout) return yield* new LatexdiffFailed({ flatten });
      return stdout;
    });
    return yield* attempt(true).pipe(
      Effect.catchIf(
        (error) =>
          error instanceof LatexdiffFailed && isBibliographyError(error),
        () =>
          Effect.logWarning(
            'Bibliography compilation failed with --flatten, retrying without --flatten',
          ).pipe(Effect.andThen(attempt(false))),
      ),
    );
  },
);

const requireDocument = Effect.fn('latexdiff.requireDocument')(function* (
  file: string,
  content: string,
) {
  // The environment the file reads, not one it has commented out.
  const read = stripLatexComments(content);
  if (
    !read.includes('\\begin{document}') ||
    !read.includes('\\end{document}')
  ) {
    return yield* new NoDocumentEnvironment({ file });
  }
});

/**
 * latexdiff of `revised` against `base`, cleaned up for compiling and
 * written to `outputPath`: the caller names the file, so it can register
 * the file's removal before the run starts. The diff runs in the workspace
 * of `roots` and reads that workspace's settings, never the calling
 * fiber's.
 */
export const latexdiff = Effect.fn('latexdiff')(function* (
  base: FileLocation,
  revised: FileLocation,
  roots: WorkspaceRoots,
  outputPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const [baseContent, revisedContent] = yield* Effect.all(
    [
      readNormalizedFile(fs, base.absolutePath),
      readNormalizedFile(fs, revised.absolutePath),
    ],
    { concurrency: 2 },
  );
  yield* requireDocument(base.absolutePath, baseContent);
  yield* requireDocument(revised.absolutePath, revisedContent);

  const flags = yield* markupFlags(roots);
  const stdout = yield* runWithFlattenFallback(
    (flatten) => [
      ...(flatten ? ['--flatten'] : []),
      '--encoding=utf8',
      '-c',
      `PICTUREENV=${LATEXDIFF_PICTURE_ENVIRONMENTS}`,
      ...flags,
      base.absolutePath,
      revised.absolutePath,
    ],
    roots,
    roots.workspace,
  );

  yield* fs.makeDirectory(path.dirname(outputPath), { recursive: true });
  yield* fs.writeFileString(outputPath, cleanDiff(stdout, revisedContent));
  yield* Effect.logDebug(
    `latexdiff wrote ${outputPath} for ${base.absolutePath} -> ${revised.absolutePath}`,
  );
});

const DISPLAY_MATH_ENVIRONMENTS = [
  'equation',
  'align',
  'alignat',
  'flalign',
  'gather',
  'multline',
  'eqnarray',
];

/** The starred (unnumbered) display environments, whose labels are removed. */
const STAR_ENV_REGEX = new RegExp(
  `\\\\begin\\{(${DISPLAY_MATH_ENVIRONMENTS.map((name) => `${name}\\*`).join('|')})\\}([\\s\\S]*?)\\\\end\\{\\1\\}`,
  'g',
);

/** Substrings that trigger extra newlines before the line for readability. */
const PACKAGES_NEEDING_NEWLINE = [
  '\\usepackage{tikz}',
  '\\usepackage{pgfplots}',
  '\\providecommand{\\DIFaddbegin}',
  '\\RequirePackage[normalem]{ulem}',
  '\\usetikzlibrary',
  '\\RequirePackage{color}',
] as const;

/** Pattern to match TEX root comments (handles various spacing: %!TEX, % !TEX, %! TEX). */
const TEX_ROOT_COMMENT = /^%\s?!\s?TEX root/;

/** Markers that indicate start of preamble content to skip (before document starts). */
const PREAMBLE_SKIP_MARKERS = ['%DIF ADD', 'Here is', '以下是'];

/** Markers that indicate document structure has begun. */
const DOCUMENT_START_MARKERS = ['\\documentclass', '\\input'];

/** Patterns to fix broken document endings after latexdiff processing. */
const DOCUMENT_END_FIXES: [RegExp, string][] = [
  [/\\end\{document\}\s*\\chapter/g, '\\chapter'],
  [/\\end\{document\}\s*\\addcontentsline/g, '\\addcontentsline'],
];

/**
 * A lone subscript or superscript latexdiff cut out of a formula, as it
 * stands inside `\\DIFdel{...}` or `\\DIFadd{...}`, and the same fragment in
 * math mode: `\\DIFdel{_1|}` becomes `\\DIFdel{$_1$}`. A fragment followed by
 * more content is left alone. The added set is the conservative subset.
 */
const DIF_MATH_FRAGMENTS: readonly {
  readonly match: string;
  readonly replacement: string;
  readonly deletedOnly?: true;
}[] = [
  // Numeric subscripts: `_1|`, `_0)`.
  { match: '_(\\d+)[\\)\\|]?', replacement: '$_$1$' },
  // Primes: `'_0)`, `''_t`.
  { match: "('+)_([a-zA-Z\\d]+)[\\)\\|]?", replacement: '$$$1_$2$' },
  // Braced subscripts with arithmetic: `_{t-1})`.
  { match: '_\\{([a-zA-Z][+-]?\\d*)\\}[\\)\\|]?', replacement: '$_{$1}$' },
  // Simple subscripts with arithmetic: `_t|`, `_k-1)`.
  { match: '_([a-zA-Z](?:[+-]\\d+)?)[\\)\\|]?', replacement: '$_$1$' },
  // Numeric superscripts: `^2`.
  { match: '\\^(\\d+)[\\)\\|]?', replacement: '$^$1$' },
  // Braced superscripts with arithmetic: `^{t-1}`.
  {
    match: '\\^\\{([a-zA-Z][+-]?\\d*)\\}[\\)\\|]?',
    replacement: '$^{$1}$',
    deletedOnly: true,
  },
  // Simple superscripts with arithmetic: `^t|`.
  {
    match: '\\^([a-zA-Z](?:[+-]\\d+)?)[\\)\\|]?',
    replacement: '$^$1$',
    deletedOnly: true,
  },
  // A command as the subscript: `_\tf`, `_{\tauf-1}`.
  {
    match: '_\\{?(\\\\(?:tf|tauf)(?:[+-]\\d+)?)[\\}\\)\\|]?',
    replacement: '$_$1$',
  },
  // A single letter before a parenthesis: `_I()`.
  { match: '_([a-zA-Z])[\\(\\)\\|]?', replacement: '$_$1$', deletedOnly: true },
];

/** Repairs to the markup latexdiff writes, applied in order: the blank
 *  lines it leaves before the closing brace of an `align`, the math
 *  fragments above, and `\\~` where it meant a non-breaking space. */
const DIF_MARKUP_FIXES: readonly [RegExp, string][] = [
  [
    /\r?\n(?:[ \t]*\r?\n)+[ \t]*\}\\end\{(align|aligned)(\*?)\}%DIFAUXCMD/g,
    '\n}\\end{$1$2}%DIFAUXCMD',
  ],
  ...(['del', 'add'] as const).flatMap((kind) => {
    const marker = `%DIF${kind.toUpperCase()}CMD`;
    return DIF_MATH_FRAGMENTS.filter(
      ({ deletedOnly }) => kind === 'del' || !deletedOnly,
    ).map(({ match, replacement }): [RegExp, string] => [
      new RegExp(`\\\\DIF${kind}\\{${match}\\}${marker}`, 'gs'),
      `\\DIF${kind}{${replacement}}${marker}`,
    ]);
  }),
  ...(['del', 'add'] as const).map((kind): [RegExp, string] => [
    new RegExp(`\\\\DIF${kind}\\{\\\\~\\}%DIF${kind.toUpperCase()}CMD`, 'gs'),
    `\\DIF${kind}{~}%DIF${kind.toUpperCase()}CMD`,
  ]),
];

/** Flattened .bbl blocks can contain macro definitions that latexdiff corrupts. */
const THEBIBLIOGRAPHY_BLOCK =
  /\\begin\{thebibliography\}\{[^}]*\}[\s\S]*?\\end\{thebibliography\}/g;

/** The real bibliography entries start here; only sanitize generated macros before it. */
const BIBITEM_START = /(?:^|\n)\s*(?:\\DIF(?:add|del)\{)?\\bibitem\b/;

/** latexdiff's output made compilable: the edited document's
 *  `\bibliography` restored over a flattened one, starred environments
 *  without labels, the preamble chatter dropped, its markup repaired. */
function cleanDiff(content: string, editedContent: string): string {
  let processed = restoreFlattenedBibliography(content, editedContent);
  processed = processStarEnvironments(processed);
  processed = processLineByLine(processed);
  for (const [pattern, replacement] of [
    ...DIF_MARKUP_FIXES,
    ...DOCUMENT_END_FIXES,
  ]) {
    processed = processed.replace(pattern, replacement);
  }
  return processed;
}

function restoreFlattenedBibliography(
  content: string,
  editedContent: string,
): string {
  // The first \bibliography the edited document reads, not one it has
  // commented out.
  const bibliography = stripLatexComments(editedContent).match(
    /\\bibliography\s*\{[^}]+\}/,
  )?.[0];
  if (!bibliography) {
    return sanitizeFlattenedBibliographyMacroPreamble(content);
  }
  return content.replaceAll(THEBIBLIOGRAPHY_BLOCK, bibliography);
}

function sanitizeFlattenedBibliographyMacroPreamble(content: string): string {
  return content.replaceAll(THEBIBLIOGRAPHY_BLOCK, (block) => {
    const bibitemStart = BIBITEM_START.exec(block);
    const preambleEnd = bibitemStart?.index ?? block.length;
    const preamble = block.slice(0, preambleEnd);
    if (!preamble.includes('\\DIFadd') && !preamble.includes('\\DIFdel')) {
      return block;
    }
    return (
      stripLatexdiffMarkupFromMacroPreamble(preamble) + block.slice(preambleEnd)
    );
  });
}

function stripLatexdiffMarkupFromMacroPreamble(content: string): string {
  let sanitized = content
    .replaceAll(/%DIF\s*>/g, '%')
    .replaceAll(
      /\\DIF(?:add|del)\{\\mbox\{%DIFAUXCMD\s*\r?\n\\([A-Za-z@]+)\s*\}\\hskip0pt%DIFAUXCMD\s*\r?\n\}/g,
      '\\$1 ',
    );

  let previous: string;
  do {
    previous = sanitized;
    sanitized = sanitized.replaceAll(/\\DIF(?:add|del)\{([^{}]*)\}/g, '$1');
  } while (sanitized !== previous);

  return sanitized;
}

function processStarEnvironments(content: string): string {
  return content.replaceAll(STAR_ENV_REGEX, (_match, envName, envContent) => {
    const cleanContent = envContent.replaceAll(/\\label\{[^}]*\}/g, '');
    return `\\begin{${envName}}${cleanContent}\\end{${envName}}`;
  });
}

function processLineByLine(content: string): string {
  let skippingPreambleBlock = false;
  let documentStarted = false;

  const processedLines = content.split('\n').flatMap((line) => {
    if (TEX_ROOT_COMMENT.test(line)) {
      return [];
    }

    // latexdiff's own header holds a skip marker (`%DIF ADD <file>`), so
    // the skip is on by the header's third line: a command ahead of the
    // class (`\pdfoutput=1`, `\PassOptionsToPackage`, `\RequirePackage`)
    // starts the document as the class does.
    if (
      DOCUMENT_START_MARKERS.some((marker) => line.includes(marker)) ||
      (skippingPreambleBlock && /^\s*\\/.test(line))
    ) {
      documentStarted = true;
      skippingPreambleBlock = false;
    } else if (
      !documentStarted &&
      PREAMBLE_SKIP_MARKERS.some((marker) => line.includes(marker))
    ) {
      skippingPreambleBlock = true;
    }

    if (skippingPreambleBlock) {
      return [];
    }

    const result: string[] = [];
    if (PACKAGES_NEEDING_NEWLINE.some((pkg) => line.includes(pkg))) {
      result.push('');
    }
    result.push(line);
    if (line.includes('\\RequirePackage{color}')) {
      result.push('');
    }
    return result;
  });

  return processedLines.join('\n') + '\n';
}
