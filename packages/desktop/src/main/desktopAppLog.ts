import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readSync,
  renameSync,
  statSync,
} from 'node:fs';
import { Result } from 'effect';
import { join } from 'node:path';
import { format } from 'node:util';
import { normalizeFilePath } from '@texra-ai/worldline/schemas';

import { app, type WebContents } from 'electron';

import { redactDiagnostics } from '@texra-ai/worldline/host';
import {
  readHomeDirectory,
  setLogSink,
  type LogEntry,
} from '@texra-ai/worldline/node';

import type { DesktopLogSnapshot } from '../shared/desktopLogMessages.js';

const LOG_FILE_NAME = 'texra-desktop.log';
const MAX_LOG_BYTES = 5 * 1024 * 1024;
const MAX_VIEWER_LOG_BYTES = 160 * 1024;
const CONSOLE_LEVELS = ['debug', 'error', 'info', 'log', 'warn'] as const;
type ConsoleLevel = (typeof CONSOLE_LEVELS)[number];

/** The process's one log file, set by {@link installDesktopAppLog} and read
 *  by the console mirror and Electron's event handlers, which run outside
 *  any runtime; undefined while file logging is off. */
let logFilePath: string | undefined;

/** Called once, by the process's bootstrap. */
export function installDesktopAppLog(): void {
  try {
    mkdirSync(getDesktopLogDirectory(), { recursive: true });
    logFilePath = getDesktopLogFilePath();
  } catch (error) {
    console.warn('TeXRA desktop file logging is disabled.', error);
    return;
  }
  try {
    if (existsSync(logFilePath) && statSync(logFilePath).size > MAX_LOG_BYTES)
      renameSync(logFilePath, `${logFilePath}.old`);
  } catch {
    // The app starts without the rotation.
  }
  setLogSink({ write: appendDesktopLogEntry });
  appendDesktopLogLine('info', '--- TeXRA desktop session started ---');
  for (const level of CONSOLE_LEVELS) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      appendDesktopLogLine(level, ...args);
      original(...args);
    };
  }
}

export function getDesktopLogDirectory(): string {
  try {
    app.setAppLogsPath();
    return app.getPath('logs');
  } catch {
    return join(app.getPath('userData'), 'logs');
  }
}

/** Where the desktop log is on disk (the snapshot carries it redacted). */
export function getDesktopLogFilePath(): string {
  return join(getDesktopLogDirectory(), LOG_FILE_NAME);
}

export function readDesktopLogSnapshot(
  /** The shown project's folder, which the snapshot masks. */
  projectFolder: string | undefined,
): DesktopLogSnapshot {
  const path = getDesktopLogFilePath();
  const redact = (text: string) =>
    redactDiagnostics(text, {
      home: Result.match(readHomeDirectory(), {
        onFailure: () => undefined,
        onSuccess: normalizeFilePath,
      }),
      workspace:
        projectFolder === undefined
          ? undefined
          : normalizeFilePath(projectFolder),
    });
  let text: string;
  let truncated = false;
  try {
    // Only the tail is read: this runs on the main thread at every change
    // while the Logs tab shows.
    const file = openSync(path, 'r');
    try {
      const { size } = fstatSync(file);
      const excerpt = Buffer.alloc(Math.min(size, MAX_VIEWER_LOG_BYTES));
      const read = readSync(
        file,
        excerpt,
        0,
        excerpt.length,
        size - excerpt.length,
      );
      text = excerpt.toString('utf8', 0, read);
      // A tail starts inside a line. That line goes: half a path or half a key
      // is not what the redaction patterns match.
      if (size > MAX_VIEWER_LOG_BYTES) {
        truncated = true;
        text = text.slice(text.indexOf('\n') + 1);
      }
    } finally {
      closeSync(file);
    }
  } catch (error) {
    truncated = false;
    text = format('Desktop log is not available: %s', error);
  }
  return {
    path: redact(normalizeFilePath(path)),
    truncated,
    text: redact(text),
  };
}

export function attachRendererConsoleLog(webContents: WebContents): void {
  webContents.on('console-message', (event) => {
    const { level } = event;
    appendDesktopLogLine(
      level === 'warning' ? 'warn' : level,
      `[renderer] ${event.message} (${event.sourceId}:${event.lineNumber})`,
    );
  });
  webContents.on('render-process-gone', (_event, details) => {
    appendDesktopLogLine('error', '[renderer] process gone', details);
  });
  webContents.on('unresponsive', () => {
    appendDesktopLogLine('warn', '[renderer] window became unresponsive');
  });
}

/** Console levels as the names Effect's structured entry uses. */
const ENTRY_LEVEL: Record<ConsoleLevel, LogEntry['level']> = {
  debug: 'DEBUG',
  error: 'ERROR',
  info: 'INFO',
  log: 'INFO',
  warn: 'WARN',
};

/** Record output that arrives as console arguments rather than as an entry. */
function appendDesktopLogLine(level: ConsoleLevel, ...args: unknown[]): void {
  appendDesktopLogEntry({
    level: ENTRY_LEVEL[level],
    fiberId: '',
    timestamp: new Date().toISOString(),
    message: format(...args),
    cause: undefined,
    annotations: {},
    spans: {},
  });
}

/** One entry, one JSON line. */
function appendDesktopLogEntry(entry: LogEntry): void {
  if (logFilePath === undefined) return;
  try {
    appendFileSync(logFilePath, `${JSON.stringify(entry)}\n`);
  } catch {
    // Logging must never become a startup dependency.
  }
}
