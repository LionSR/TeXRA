import { ByteSize, DateTime, Duration, identity } from 'effect';

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: 'grapheme',
});

/**
 * A time, in epoch milliseconds, as a model reads it: the process's local
 * wall time with its UTC offset and its zone named
 * (`2030-01-31T09:00:00.000+01:00[Europe/Berlin]`), so a model asked to act
 * "at 9am" knows whose 9am.
 */
export const formatLocalTime = (millis: number): string =>
  DateTime.formatIsoZoned(
    DateTime.makeZonedUnsafe(millis, { timeZone: DateTime.zoneMakeLocal() }),
  );

/** A time, in epoch milliseconds, in UTC to the second
 *  (`2026-11-20 09:15:02`): what a listing or a log row shows. */
export const formatUtcSecond = (millis: number): string =>
  new Date(millis).toISOString().replace('T', ' ').slice(0, 19);

/**
 * Compact duration capped at two units (`45s`, `3m 5s`, `1h 1m`).
 *
 * Floored to whole seconds; zero, negative and sub-second durations read
 * `0s` (elapsed displays start from zero: goal timings, server uptime). The
 * largest unit is the day (`365d 2h`).
 */
export function formatCompactDuration(durationMs: number): string {
  const wholeSeconds = Math.floor(Math.max(0, durationMs) / 1000) * 1000;
  if (wholeSeconds === 0) return '0s';
  return largestTwoUnits(wholeSeconds);
}

/** `Duration.format` names every non-zero unit, largest first. */
const largestTwoUnits = (ms: number): string =>
  Duration.format(Duration.millis(ms)).split(' ').slice(0, 2).join(' ');

/**
 * A coarse wait (`1d 20h`, `20h 22m`, `5m`), as a used-up plan's reset is
 * worded: two units at most, whole minutes, and no minutes once it reaches a
 * day (two units alone would back-fill a zero hour with them, `1d 58m`); under a
 * minute is `less than a minute`.
 */
export function formatResetDuration(durationMs: number): string {
  const wholeMinutes = Math.floor(Math.max(0, durationMs) / 60_000);
  if (wholeMinutes === 0) return 'less than a minute';
  const flooredMinutes =
    wholeMinutes >= 1440 ? wholeMinutes - (wholeMinutes % 60) : wholeMinutes;
  return largestTwoUnits(flooredMinutes * 60_000);
}

const countFormat = new Intl.NumberFormat('en-US');

/** A count with English thousands separators (`200,000`). Model-facing text
 *  reads the same on every host, whatever its locale. */
export function formatCount(count: number): string {
  return countFormat.format(count);
}

/** A byte size in binary units, to two decimals (`1.5 MiB`, `1023 B`):
 *  how every host and every model-facing limit words a size. `bytes` is a
 *  whole number. */
export function formatBytes(bytes: number): string {
  return ByteSize.format(ByteSize.bytes(bytes), { system: 'binary' });
}

/** A wall time in seconds to one decimal (`1.2s`), as a child run's
 *  delivery and summary and a shell command's result read it. */
export function formatWallTime(durationMs: number): string {
  return `${(durationMs / 1000).toFixed(1)}s`;
}

/**
 * Format token counts for compact usage displays.
 *
 * Token displays intentionally stay raw until they exceed 4096, the common
 * small-context threshold where an abbreviated number starts buying space. Once
 * k-format rounding would print `1000k`, switch to `M` instead.
 */
export function formatCompactTokenCount(tokens: number): string {
  if (tokens >= 999_500) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens > 4096) return `${Math.round(tokens / 1000)}k`;
  return `${tokens}`;
}

/**
 * Regular English plural of a noun phrase whose head noun is its last word:
 * a consonant + `y` becomes `ies`, a sibilant ending takes `es`, everything
 * else takes `s`. Irregular nouns are not guessed — a caller with one passes
 * `plural` explicitly.
 */
function regularPlural(singular: string): string {
  if (/[^aeiou]y$/i.test(singular)) return `${singular.slice(0, -1)}ies`;
  if (/(?:s|x|z|ch|sh)$/i.test(singular)) return `${singular}es`;
  return `${singular}s`;
}

/** Return the singular or plural form of `singular` based on `count`. */
export function pluralize(
  count: number,
  singular: string,
  plural?: string,
): string {
  return count === 1 ? singular : (plural ?? regularPlural(singular));
}

/**
 * Format a result count with proper pluralization.
 * Example: formatResultCount(3, 'result') returns "3 results"
 */
export function formatResultCount(
  count: number,
  singular: string,
  plural?: string,
): string {
  return `${count} ${pluralize(count, singular, plural)}`;
}

/** What stands between two facts printed on one line, in every host. */
export const FACT_SEPARATOR = ' · ';

/** What stands between a label and the detail that explains it
 *  (`Retry — the model timed out`), in every host. */
export const DETAIL_SEPARATOR = ' — ';

/**
 * Facts on one line (`3 agents · 1 needs you`), leaving out the absent and
 * empty ones, so a caller lists each fact with its condition and no filter.
 */
export function joinFacts(
  facts: readonly (string | false | null | undefined)[],
): string {
  return facts.filter(Boolean).join(FACT_SEPARATOR);
}

const WORD_LISTS = {
  and: new Intl.ListFormat('en', { type: 'conjunction' }),
  or: new Intl.ListFormat('en', { type: 'disjunction' }),
} as const;

/**
 * Items as an English list joined by `and` or `or` (`a`, `a or b`,
 * `a, b, or c`), so every sentence that names several things reads the same.
 */
export function formatWordList(
  items: Iterable<string>,
  conjunction: keyof typeof WORD_LISTS,
): string {
  return WORD_LISTS[conjunction].format(items);
}

/**
 * The first `max` items of a list, then how many it leaves out
 * (`a, b, c +2 more`), so every clipped list reads the same.
 */
export function formatClippedList(
  items: readonly string[],
  max: number,
): string {
  const shown = items.slice(0, max).join(', ');
  const hidden = items.length - Math.min(items.length, max);
  return hidden > 0 ? `${shown} +${hidden} more` : shown;
}

/**
 * Normalize CRLF line endings and split into content lines.
 * A trailing newline does not produce a phantom empty element.
 *
 * @example
 * splitContentLines('a\nb\nc')   // ['a', 'b', 'c']
 * splitContentLines('a\nb\nc\n') // ['a', 'b', 'c']
 * splitContentLines('')          // []
 */
export function splitContentLines(text: string): string[] {
  if (!text) return [];
  if (!text.includes('\n')) return [text];
  const lines = text.replaceAll('\r\n', '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  return lines;
}

/** The first non-blank line of `text`, trimmed; `''` when it has none. */
export function firstLine(text: string): string {
  const start = text.search(/\S/);
  if (start === -1) return '';
  const end = text.indexOf('\n', start);
  return text.slice(start, end === -1 ? undefined : end).trimEnd();
}

/**
 * The first sentence of `text`: through the first `.`, `!` or `?` that ends
 * a word, or to the end of its first line when that comes sooner. All of
 * `text`, trimmed, when it has neither.
 */
export function firstSentence(text: string): string {
  const trimmed = text.trim();
  const end = /[.!?](?=\s|$)|\n/.exec(trimmed);
  return end === null ? trimmed : trimmed.slice(0, end.index + 1).trim();
}

const MARKDOWN_HEADING_MARK = /^#{1,6}\s+/;

/**
 * The text of a Markdown heading line (`'Objective'` for `'### Objective'`),
 * or `undefined` when `line` is no heading: `#tag` and a bare `#` are prose.
 */
export function headingText(line: string): string | undefined {
  return MARKDOWN_HEADING_MARK.test(line)
    ? line.replace(MARKDOWN_HEADING_MARK, '')
    : undefined;
}

/**
 * Count the number of lines in a string.
 * Handles both Unix (\n) and Windows (\r\n) line endings.
 * A trailing newline does not count as an extra line.
 *
 * @example
 * countLines('a\nb\nc') // 3
 * countLines('a\nb\nc\n') // 3 (trailing newline ignored)
 * countLines('') // 0
 */
export function countLines(text: string): number {
  // A CRLF ends at the same character as an LF. Count each content
  // line from its start, without allocating an array of the lines.
  let count = 0;
  let start = 0;
  while (start < text.length) {
    count += 1;
    const end = text.indexOf('\n', start);
    if (end === -1) break;
    start = end + 1;
  }
  return count;
}

// The segment iterator is lazy, but preparing a large input for it is
// expensive. Grow the prefix until we see a grapheme beyond the budget
// or have used all the text. A partial grapheme at the end can grow as
// more text arrives, so only a boundary already inside the prefix counts.
function clippedText(
  text: string,
  maxLen: number,
  format: (source: string) => string,
): string {
  let size = Math.max(1, Math.ceil(maxLen) + 1) * 2;
  for (;;) {
    let source = text;
    if (size < text.length) {
      // A split surrogate could make the start of a combining mark look
      // like an extra grapheme.
      const pair = (text.codePointAt(size - 1) ?? 0) > 0xffff;
      source = text.slice(0, pair ? size + 1 : size);
    }
    const value = format(source);
    let length = value.length;
    if (value && length > maxLen) {
      if (maxLen <= 0) return '…';
      // Each printable ASCII character and LF is one grapheme. Join the
      // pieces so a short label does not retain a large source string.
      if (Number.isInteger(maxLen) && !/[^ -~\n]/.test(value)) {
        return [value.slice(0, maxLen - 1), '…'].join('');
      }
      const prefix: string[] = [];
      for (const { segment } of graphemeSegmenter.segment(value)) {
        if (prefix.length >= maxLen) {
          prefix[maxLen - 1] = '…';
          return prefix.join('');
        }
        prefix.push(segment);
      }
      length = prefix.length;
    }
    if (source.length === text.length) return value;
    // A single run of whitespace or combining marks can occupy the
    // entire prefix. Without an internal break, take one full pass.
    size = length < 2 ? text.length : size * 4;
  }
}

/**
 * Truncate a string to `maxLen` grapheme clusters with a trailing ellipsis (`…`).
 * Returns the original string unchanged if it fits within the limit.
 *
 * Uses `Intl.Segmenter` so multi-codepoint graphemes (ZWJ emoji sequences like
 * 👨‍👩‍👧, combining diacritics, …) are counted and cut as single units — no
 * split surrogates and no torn emoji.
 *
 * @example
 * truncateWithEllipsis('short', 60)           // 'short'
 * truncateWithEllipsis('a very long text', 10) // 'a very lo…'
 */
export function truncateWithEllipsis(text: string, maxLen: number): string {
  return clippedText(text, maxLen, identity);
}

// eslint-disable-next-line no-control-regex -- the C0/C1 control ranges are the match target
const CONTROL_CHARACTERS = /[\x00-\x1f\x7f-\x9f]/g;

/**
 * `body` in a fenced code block whose fence is longer than the longest
 * backtick run in it: a fence closes only on a run at least as long as the
 * one that opened it, so a body holding its own fences (a diff of a Markdown
 * file, a tool's output) cannot end the block early.
 */
export function fencedBlock(body: string, info = ''): string {
  let longestRun = 0;
  for (const run of body.matchAll(/`+/g)) {
    longestRun = Math.max(longestRun, run[0].length);
  }
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}${info}\n${body}\n${fence}`;
}

/**
 * Replace every C0/C1 control character (tab and newline included) with
 * `replacement`, so untrusted text cannot inject terminal escapes.
 */
export function stripControlCharacters(text: string, replacement = ''): string {
  return text.replaceAll(CONTROL_CHARACTERS, replacement);
}

/** `text` on one line: every whitespace run one space, none at the ends. */
export function collapseWhitespace(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim();
}

/**
 * Collapse whitespace first, then truncate to a fixed-width one-line summary.
 */
export function truncateSummary(text: string, maxLength: number): string {
  return clippedText(text, maxLength, collapseWhitespace);
}

/**
 * The shared width for a "here's roughly what this was" preview — a bash
 * command, an agent prompt, a queued follow-up — shown alongside a tool-run
 * or approval summary. Not a hard protocol limit, just the width every such
 * preview in the codebase already converged on.
 */
const PREVIEW_MAX_LENGTH = 60;

/**
 * Truncate `text` to a fixed preview width. Unlike {@link truncateSummary},
 * this does not collapse whitespace first, so a multi-line `text` (an agent
 * prompt, say) keeps its embedded newlines up to the budget — every call
 * site here already passes text that is one line in practice.
 */
export function previewLabel(text: string): string {
  return truncateWithEllipsis(text, PREVIEW_MAX_LENGTH);
}

/**
 * Format a USD cost value as a display string with three decimal places.
 * e.g. `0.012` → `'$0.012'`
 */
export function formatCostUsd(cost: number): string {
  return `$${cost.toFixed(3)}`;
}
