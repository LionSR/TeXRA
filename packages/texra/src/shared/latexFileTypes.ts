// Local imports
import { hasExtension } from '@texra-ai/worldline/schemas';

/**
 * LaTeX file extensions that can be compiled to PDF.
 */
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
