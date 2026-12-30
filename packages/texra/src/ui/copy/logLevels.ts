/**
 * How a log level reads in every web renderer: its word and its icon, so the
 * progress view's log lines and the desktop Logs tab cannot mark one severity
 * two ways. The tone gives the icon its colour, as it does a run's status.
 */
import type { LogLevel } from '@texra-ai/worldline/schemas';
import type { StatusLook } from '@ui/copy/runStatus';

export interface LogLevelLook extends StatusLook {
  readonly label: string;
}

export const LOG_LEVEL_LOOK: Readonly<Record<LogLevel, LogLevelLook>> =
  Object.freeze({
    error: Object.freeze({ tone: 'danger', label: 'Error' }),
    warn: Object.freeze({ tone: 'warning', label: 'Warning' }),
    info: Object.freeze({
      tone: 'neutral',
      glyph: 'circle-info',
      label: 'Info',
    }),
    debug: Object.freeze({ tone: 'neutral', glyph: 'code', label: 'Debug' }),
  });
