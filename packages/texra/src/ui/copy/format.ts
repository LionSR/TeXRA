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
 *  with no room for words (`3h ago`). These and the month headings are words
 *  inside English text, so they do not follow the system locale. */
const RELATIVE_TIME_FORMATS = Object.freeze({
  long: new Intl.RelativeTimeFormat('en', { numeric: 'auto' }),
  narrow: new Intl.RelativeTimeFormat('en', {
    numeric: 'auto',
    style: 'narrow',
  }),
});
const MONTH_HEADING = new Intl.DateTimeFormat('en', {
  month: 'long',
  year: 'numeric',
});
const DAY_MS = 86_400_000;
/** The mean Gregorian year, and a twelfth of it as the month. */
const YEAR_MS = 31_556_952_000;
const MONTH_MS = YEAR_MS / 12;

/** What a distance is measured in. No quarters: a bare size has no unit for
 *  them. */
type AgeUnit = Exclude<Intl.RelativeTimeFormatUnit, 'quarter' | 'quarters'>;

/** The signed distance and the calendar unit shared by a time and its tooltip. */
export type RelativeTime =
  | readonly [value: number, unit: AgeUnit, recent: boolean]
  | undefined;

/** The distance in words for a tooltip, in a narrow row, or as its bare size
 *  (`3h`) in a column that holds nothing but times past. */
export function formatRelativeTime(
  age: RelativeTime,
  style: keyof typeof RELATIVE_TIME_FORMATS | 'compact' = 'long',
): string {
  if (!age) return '';
  const [value, unit, recent] = age;
  // A row's clock ticks every thirty seconds. Show “now” until a minute
  // has passed, retaining the exact seconds in its tooltip.
  if (style !== 'long' && recent)
    return RELATIVE_TIME_FORMATS.narrow.format(0, 'second');
  if (style !== 'compact')
    return RELATIVE_TIME_FORMATS[style].format(value, unit);
  return new Intl.NumberFormat('en', {
    style: 'unit',
    unit,
    // A narrow month reads as minutes do: `5m`.
    unitDisplay: unit === 'month' ? 'short' : 'narrow',
  }).format(Math.abs(value));
}

/** Local calendar days from `now` to `then`: 0 today, -1 yesterday. */
function calendarDays(then: Date, now: Date): number {
  const day = (d: Date) =>
    Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
  return day(then) - day(now);
}

/** The heading a moment goes under in a list of past work: its day while that
 *  is near, then its month. */
export function dayHeading(timestamp: number, nowMs: number): string {
  const then = new Date(timestamp);
  const days = -calendarDays(then, new Date(nowMs));
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days <= 7) return 'Previous 7 days';
  if (days <= 30) return 'Previous 30 days';
  return MONTH_HEADING.format(then);
}

/**
 * Calendar-aware "X ago" / "in X" (`yesterday`, `last week`, `in 3 hours`),
 * the largest unit the distance fills: seconds, minutes and hours by elapsed
 * time, days and larger by local calendar boundaries, weeks starting Sunday.
 * `nowMs` is the moment it is measured from: the caller's own clock tick.
 * Every surface that says how long ago something was reads this, so a row
 * and its tooltip cannot round one moment two ways.
 */
export function ageOf(timestamp: number, nowMs: number): RelativeTime {
  if (!timestamp) return undefined;
  const ms = timestamp - nowMs;
  const abs = Math.abs(ms);
  const time = (value: number, unit: AgeUnit): RelativeTime => [
    value,
    unit,
    ms > -60_000,
  ];
  if (abs < 60_000) return time(Math.trunc(ms / 1000), 'second');
  if (abs < 3_600_000) return time(Math.trunc(ms / 60_000), 'minute');

  const then = new Date(timestamp);
  const now = new Date(nowMs);
  const days = calendarDays(then, now);
  if (abs < DAY_MS && days === 0)
    return time(Math.trunc(ms / 3_600_000), 'hour');
  if (abs < 7 * DAY_MS && days !== 0 && Math.abs(days) < 7)
    return time(days, 'day');
  if (abs < MONTH_MS)
    return time((days - then.getDay() + now.getDay()) / 7, 'week');

  const years = then.getFullYear() - now.getFullYear();
  const months = years * 12 + then.getMonth() - now.getMonth();
  if (abs < YEAR_MS && Math.abs(months) < 12) return time(months, 'month');
  return time(years, 'year');
}
