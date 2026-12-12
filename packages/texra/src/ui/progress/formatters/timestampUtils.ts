/**
 * Timestamp formatting utilities for progress view formatters.
 */

import { html, type TemplateResult } from 'lit';

import { formatRelativeTime } from '@ui/copy/format';
import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';

/** A time of day to the second, as a stage or a background task prints it. */
export const TIME_OF_DAY = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const TIME_OF_DAY_TO_MINUTE = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

/** A row's time of day, and the full moment for its tooltip in the short
 *  date-time every host prints. */
export function formatDisplayTimestamp(
  date: Date,
  precision: 'minute' | 'second' = 'second',
): {
  timeDisplay: string;
  tooltipTimestamp: string;
} {
  return {
    timeDisplay: (precision === 'minute'
      ? TIME_OF_DAY_TO_MINUTE
      : TIME_OF_DAY
    ).format(date),
    tooltipTimestamp: formatShortDateTime(date) ?? '',
  };
}

/** A message's time of day to the minute, as the `<time>` its meta line
 *  shows, with the full moment as its tooltip. */
export function messageTimestamp(timestamp: number): TemplateResult {
  const date = new Date(timestamp);
  const { timeDisplay, tooltipTimestamp } = formatDisplayTimestamp(
    date,
    'minute',
  );
  // prettier-ignore
  return html`<time class="message-timestamp" datetime=${date.toISOString()} title=${tooltipTimestamp}>${timeDisplay}</time>`;
}

/** How long ago `timestamp` was, as a row's narrow `<time>` (`3h ago`),
 *  measured from the caller's clock tick. A row's clock ticks as slowly as
 *  every 30 seconds, so under a minute it says `now` rather than a seconds
 *  count that tick would leave stale; the tooltip keeps the seconds. */
export function relativeTimestamp(
  timestamp: number,
  nowMs: number,
  className: string,
): TemplateResult {
  const shown = nowMs - timestamp < 60_000 ? nowMs : timestamp;
  // prettier-ignore
  return html`<time class=${className} datetime=${new Date(timestamp).toISOString()}>${formatRelativeTime(shown, nowMs, 'narrow')}</time>`;
}
