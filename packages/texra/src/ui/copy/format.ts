import type { LineChanges } from '@texra-ai/worldline/schemas';

/**
 * How a renderer words a size, a change, a moment and a switch: English
 * copy every host prints the same way.
 */
/** A file's line range as a path suffix: `:5-9`, `:5` for one line or an
 *  open end, and nothing for a whole file. */
export function formatLineRange(
  startLine: number | undefined,
  endLine: number | undefined,
): string {
  if (!startLine) return '';
  return endLine && endLine !== startLine
    ? `:${startLine}-${endLine}`
    : `:${startLine}`;
}

/** A change's line counts as a diff prints them (`+3 -1`). */
export function formatLineChanges({ added, removed }: LineChanges): string {
  return `+${added} -${removed}`;
}

/** A model's or skill's switch as a word, in every list that shows it. */
export function enabledLabel(enabled: boolean): string {
  return enabled ? 'enabled' : 'disabled';
}

/** A relative time in a sentence or a tooltip (`3 hours ago`), and in a row
 *  with no room for words (`3h ago`). */
const RELATIVE_TIME_FORMATS = Object.freeze({
  long: new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }),
  narrow: new Intl.RelativeTimeFormat(undefined, {
    numeric: 'auto',
    style: 'narrow',
  }),
});
const DAY_MS = 86_400_000;
/** The mean Gregorian year, and a twelfth of it as the month. */
const YEAR_MS = 31_556_952_000;
const MONTH_MS = YEAR_MS / 12;

/**
 * Calendar-aware "X ago" / "in X" (`yesterday`, `last week`, `in 3 hours`),
 * the largest unit the distance fills: seconds, minutes and hours by elapsed
 * time, days and larger by local calendar boundaries, weeks starting Sunday.
 * `nowMs` is the moment it is measured from: the caller's own clock tick.
 * Every surface that says how long ago something was reads this, so a row
 * and its tooltip cannot round one moment two ways.
 */
export function formatRelativeTime(
  timestamp: number,
  nowMs: number,
  style: keyof typeof RELATIVE_TIME_FORMATS = 'long',
): string {
  if (!timestamp) return '';
  const relativeTimeFormat = RELATIVE_TIME_FORMATS[style];
  const then = new Date(timestamp);
  const now = new Date(nowMs);
  const ms = timestamp - now.getTime();
  const abs = Math.abs(ms);
  const calendarDay = (d: Date) =>
    Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
  const days = calendarDay(then) - calendarDay(now);
  const years = then.getFullYear() - now.getFullYear();
  const quarters =
    years * 4 +
    Math.floor(then.getMonth() / 3) -
    Math.floor(now.getMonth() / 3);

  if (abs < 60_000)
    return relativeTimeFormat.format(Math.trunc(ms / 1000), 'second');
  if (abs < 3_600_000)
    return relativeTimeFormat.format(Math.trunc(ms / 60_000), 'minute');
  if (abs < DAY_MS && days === 0) {
    return relativeTimeFormat.format(Math.trunc(ms / 3_600_000), 'hour');
  }
  if (abs < 7 * DAY_MS && days !== 0 && Math.abs(days) < 7) {
    return relativeTimeFormat.format(days, 'day');
  }
  if (abs < MONTH_MS) {
    return relativeTimeFormat.format(
      (days - then.getDay() + now.getDay()) / 7,
      'week',
    );
  }
  if (abs < 3 * MONTH_MS) {
    return relativeTimeFormat.format(
      years * 12 + then.getMonth() - now.getMonth(),
      'month',
    );
  }
  if (abs < YEAR_MS && Math.abs(quarters) < 4)
    return relativeTimeFormat.format(quarters, 'quarter');
  return relativeTimeFormat.format(years, 'year');
}
