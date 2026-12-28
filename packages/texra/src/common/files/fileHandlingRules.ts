import { hasExtension } from '@texra-ai/worldline/schemas';

/** LaTeX file extensions that can be compiled to PDF. */
export const LATEX_EXTENSIONS = Object.freeze([
  '.tex',
  '.ltx',
  '.latex',
] as const);

/** Every LaTeX file under a directory, as a glob (a search's pattern). */
export const LATEX_FILE_GLOB = `**/*.{${LATEX_EXTENSIONS.map((ext) =>
  ext.slice(1),
).join(',')}}`;

/**
 * Returns true if the file has a LaTeX extension (.tex, .ltx, .latex).
 * Use this for features that should work with all LaTeX document types.
 */
export function isLatexFile(filePath: string): boolean {
  return LATEX_EXTENSIONS.some((ext) => hasExtension(filePath, ext));
}

/**
 * The folder beside a document that its build writes into: the LaTeX
 * Workshop output directory TeXRA recommends, and so build output no
 * listing descends into.
 */
export const LATEX_BUILD_DIRECTORY = 'build';

/** The suffix a workspace diff carries after the edited file's stem. */
export const WORKSPACE_DIFF_SUFFIX = '_diff';

/**
 * Directories that never hold a source the user works on: build output,
 * package and environment trees. Lowercase; a directory name is compared
 * case-insensitively.
 */
const MANAGED_DIRECTORIES = Object.freeze([
  LATEX_BUILD_DIRECTORY,
  'node_modules',
  '__pycache__',
  'venv',
  'versions',
]);

/** Text a run can work on: plain text, Markdown and every LaTeX source. */
const INPUT_EXTENSIONS = Object.freeze(['.txt', ...LATEX_EXTENSIONS, '.md']);

/**
 * Built-in file discovery rules. These are product behavior, not settings.
 * Every name is lowercase: the listing compares a lowercased path to them.
 */
export const FILE_HANDLING_RULES = Object.freeze({
  /** Extensions listed per document file type (`DocumentFileType`). */
  included: Object.freeze({
    // What a message may attach: only types some model provider takes
    // (`takesImageType` and `takesAudioType` in `@texra-ai/llm`). Whether a
    // file is media at all is `isMediaFile`.
    media: Object.freeze([
      '.png',
      '.pdf',
      '.jpeg',
      '.jpg',
      '.gif',
      '.heic',
      '.heif',
      '.webp',
      '.bmp',
      '.tif',
      '.tiff',
      '.wav',
      '.weba',
      '.m4a',
      '.mp3',
      '.aiff',
      '.aac',
      '.opus',
      '.ogg',
      '.flac',
    ]),
    input: INPUT_EXTENSIONS,
    context: Object.freeze([
      ...INPUT_EXTENSIONS,
      '.bib',
      '.bbl',
      '.cls',
      '.sty',
    ]),
  }),
  ignored: Object.freeze({
    inputFiles: Object.freeze(['command.tex', 'commands.tex', 'preamble.tex']),
    /** Skipped when listing the text files a run can take. */
    directories: Object.freeze([
      ...MANAGED_DIRECTORIES,
      'figures',
      'media',
      'figs',
      'stuff',
      'draft',
      'miscellaneous',
    ]),
    keywords: Object.freeze([
      'makefile',
      'template',
      // A latexdiff output is never a source to list.
      WORKSPACE_DIFF_SUFFIX,
      'draw',
      'versions',
      'history',
      '.egg-info',
      'venv',
      'yaml',
    ]),
  }),
});
