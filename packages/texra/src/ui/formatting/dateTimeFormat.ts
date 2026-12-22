/** The date-time formats every host shares. Safe for any of the three hosts:
 *  only the global `Intl`/`Date`, no `vscode` and no Node built-ins. */

const SHORT_DATE_TIME = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

/**
 * A moment as every host prints it in a list or a row: locale-aware, short
 * month, no seconds (`Nov 14, 2026, 09:12 AM`).
 */
export const formatShortDateTime = (at: number | Date): string =>
  SHORT_DATE_TIME.format(at);
