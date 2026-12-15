import { getBasename, normalizeFilePath } from '@texra-ai/worldline/schemas';
import { FILE_HANDLING_RULES } from '@texra/common/files/fileHandlingRules';
import { getIncludedExtensions } from '@texra/common/files/fileTypeUtils';
import type { DocumentFileType } from '@texra/shared/launcher/fileTypes';

/**
 * One include/exclude file-filter shape, shared verbatim from category
 * selection through to normalization — `prepareFileFilters` fills these same
 * fields in place rather than renaming them.
 */
export interface FileFilterConfig {
  include: string[];
  excludeExtensions: string[];
  excludeDirs: string[];
  excludeKeywords: string[];
  excludeFiles: string[];
}

function normalizeList(values: readonly string[]): string[] {
  return values
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length > 0);
}

const { ignored } = FILE_HANDLING_RULES;

/** The files a text field of the launch form lists. */
export function getFileListConfig(
  fileType: Exclude<DocumentFileType, 'media'>,
): FileFilterConfig {
  return {
    include: getIncludedExtensions(fileType),
    excludeExtensions: [...ignored.fileExtensions],
    excludeDirs: [...ignored.directories],
    excludeKeywords: [...ignored.keywords],
    excludeFiles: [...ignored.inputFiles],
  };
}

export function prepareFileFilters(config: FileFilterConfig): FileFilterConfig {
  return {
    include: normalizeList(config.include),
    excludeExtensions: normalizeList(config.excludeExtensions),
    excludeKeywords: normalizeList(config.excludeKeywords),
    excludeDirs: normalizeList(config.excludeDirs).map((dir) =>
      normalizeFilePath(dir).replace(/^\//, '').replace(/\/$/, ''),
    ),
    excludeFiles: normalizeList(config.excludeFiles),
  };
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * Whether `name` holds `keyword` as a word of its own: where the keyword
 * begins or ends with a letter or digit, the name has none against it. So
 * `_diff` hides `main_diff.tex` and not `reaction_diffusion.tex`, and `draw`
 * hides `draw.py` and not `drawbacks.md`.
 */
function nameHasWord(name: string, keyword: string): boolean {
  for (
    let at = name.indexOf(keyword);
    at !== -1;
    at = name.indexOf(keyword, at + 1)
  ) {
    const before = name.charAt(at - 1);
    const after = name.charAt(at + keyword.length);
    const openStart =
      WORD_CHARACTER.test(keyword.charAt(0)) && WORD_CHARACTER.test(before);
    const openEnd =
      WORD_CHARACTER.test(keyword.charAt(keyword.length - 1)) &&
      WORD_CHARACTER.test(after);
    if (!openStart && !openEnd) return true;
  }
  return false;
}

export function passesFileFilters(
  relativePath: string,
  filters: FileFilterConfig,
): boolean {
  if (!relativePath) return false;
  const lowerPath = relativePath.toLowerCase();
  if (
    filters.include.length > 0 &&
    !filters.include.some((ext) => lowerPath.endsWith(ext))
  )
    return false;
  if (filters.excludeExtensions.some((ext) => lowerPath.endsWith(ext)))
    return false;
  if (!shouldVisitDirectory(lowerPath, filters)) return false;
  const name = getBasename(lowerPath);
  return (
    !filters.excludeFiles.includes(name) &&
    !filters.excludeKeywords.some((kw) => nameHasWord(name, kw))
  );
}

/** Files and directories both omit hidden paths and excluded subtrees. */
export function shouldVisitDirectory(
  relativePath: string,
  filters: Pick<FileFilterConfig, 'excludeDirs'>,
): boolean {
  const lower = normalizeFilePath(relativePath).toLowerCase();
  const segments = lower.split('/');
  return (
    !segments.some((part) => part.startsWith('.') && part.length > 1) &&
    !filters.excludeDirs.some((dir) =>
      dir.includes('/')
        ? `/${lower}/`.includes(`/${dir}/`)
        : segments.includes(dir),
    )
  );
}
