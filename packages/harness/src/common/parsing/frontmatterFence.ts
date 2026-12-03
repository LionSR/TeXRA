// Third-party imports
import type { Result } from 'effect';

// Local imports
import { safeParseYaml } from '@common/parsing/safeParseYaml';

// Matches a line that is exactly `---`, tolerant of a trailing `\r` so a
// CRLF-edited file still fences correctly. `$` in multiline mode also
// matches end-of-string, so a fence line need not be newline-terminated.
const FENCE_LINE_RE = () => /^---\r?(?:\n|$)/gm;

/** A markdown file read as frontmatter and body, or which fence it lacks. */
type FrontmatterFile =
  | {
      kind: 'ok';
      /** The block's YAML value, or why it does not parse. */
      frontmatter: Result.Result<unknown, Error>;
      /** The text after the block, trimmed. */
      body: string;
    }
  | { kind: 'no-opening-fence' }
  | { kind: 'no-closing-fence' };

/**
 * Read a markdown file that opens with a `---`-delimited YAML frontmatter
 * block (a skill, a plugin's command or agent): the block parsed and the body
 * trimmed. Both delimiters must be `---` on their own line, and a leading
 * byte order mark is not part of the opening one. What a missing fence, a
 * block that does not parse or an empty body means is the caller's.
 */
export function readFrontmatter(file: string): FrontmatterFile {
  const content = file.replace(/^﻿/, '');
  const fenceLineRe = FENCE_LINE_RE();
  const opening = fenceLineRe.exec(content);
  if (!opening || opening.index !== 0) {
    return { kind: 'no-opening-fence' };
  }

  fenceLineRe.lastIndex = opening[0].length;
  const closing = fenceLineRe.exec(content);
  if (!closing) {
    return { kind: 'no-closing-fence' };
  }

  return {
    kind: 'ok',
    frontmatter: safeParseYaml(
      content.slice(opening[0].length, closing.index).replaceAll('\r\n', '\n'),
    ),
    body: content.slice(closing.index + closing[0].length).trim(),
  };
}
