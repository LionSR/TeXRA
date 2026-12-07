// Fenced code blocks in Markdown, for the doc gates. Bare Node: the gates run
// before anything is installed.

const FENCE_OPEN = /^\s*(`{3,}|~{3,})/u;

/**
 * The text with every line of a fenced code block, its fence lines included,
 * made empty, so line numbers stay as they are. A block ends at a line of at
 * least as many of the character that opened it and nothing else: a
 * four-backtick block may hold a three-backtick example.
 */
export function blankFencedLines(text) {
  let open = null;
  return text
    .split('\n')
    .map((line) => {
      const run = FENCE_OPEN.exec(line)?.[1];
      if (open === null) {
        if (run === undefined) return line;
        open = run;
        return '';
      }
      if (
        run !== undefined &&
        run[0] === open[0] &&
        run.length >= open.length &&
        line.trim() === run
      ) {
        open = null;
      }
      return '';
    })
    .join('\n');
}
