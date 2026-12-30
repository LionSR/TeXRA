import '@awesome.me/webawesome/dist/components/details/details.js';
import { html, nothing, render, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { Hash, type LogLevel, Result, Schema } from 'effect';
import {
  decodingDefault,
  entryDetail,
  entryLine,
  formatUtcSecond,
  truncateSummary,
} from '@texra-ai/worldline/schemas';
import { postToMain } from './messageRoutes';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { LOG_LEVEL_LOOK, type LogLevelLook } from '@ui/copy/logLevels';
import { statusGlyph } from '@ui/copy/runStatus';
import type { IconName } from '@ui/wa/iconNames';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { renderEmptyState } from '@ui/wa/emptyState';
import { renderLoadingState } from '@ui/wa/loadingState';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { normalizeLineEndings } from '@texra/shared/utils/lineEndings';
import {
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
  desktopCommandIcon,
} from '../shared/desktopCommandSurface';
import {
  DESKTOP_LOG_COMMANDS,
  type DesktopSetLogMessage,
} from '../shared/desktopLogMessages';
import { WORKBENCH_KIND_META } from '../shared/desktopShellState';

/**
 * One line of the desktop log file. The main process writes the structured
 * entry it receives from the shared log sink as JSON, so the renderer reads
 * severity, time, and identity as fields instead of recovering them from a
 * formatted line. Levels are Effect's own names (`WARN`, `ERROR`, ...).
 */
const DesktopLogLineSchema = Schema.Struct({
  level: Schema.String,
  timestamp: Schema.String,
  message: Schema.Unknown,
  cause: Schema.optional(Schema.String),
  annotations: decodingDefault(
    Schema.Record(Schema.String, Schema.Unknown),
    {},
  ),
  spans: decodingDefault(Schema.Record(Schema.String, Schema.Number), {}),
  fiberId: decodingDefault(Schema.String, ''),
});

type DesktopLogLine = typeof DesktopLogLineSchema.Type;

/**
 * The display text for one line: its message, then whatever the entry carries
 * that the row's own level and time fields do not already show.
 */
function desktopLogLineText(line: DesktopLogLine): string {
  return [entryLine(line), ...entryDetail(line)].join('\n');
}

/** An ISO timestamp in UTC to the second; an unparsable one as is. */
function formatTimestamp(isoTimestamp: string): string {
  const millis = Date.parse(isoTimestamp);
  return Number.isFinite(millis) ? formatUtcSecond(millis) : isoTimestamp;
}

type DesktopLogLevel = keyof typeof LOG_LEVEL_LOOK | 'unknown';

/** A log line's level, as the log sink writes it. */
type EntryLevel = Uppercase<LogLevel.Severity>;

interface DesktopLogEntry {
  readonly id: string;
  readonly level: DesktopLogLevel;
  readonly raw: string;
  readonly summary: string;
  /** Absent on a partial entry: a line the sink did not write whole. */
  readonly timestamp: string | undefined;
}

interface LogViewerState {
  entries: readonly DesktopLogEntry[];
  status: 'loading' | 'ready';
  /** The log file's path, redacted for display, and whether only its end
   *  is shown. */
  path: string;
}

interface LogsPaneController {
  /**
   * Root element, hosted by the Logs tab, so the log can stay open next to a
   * running stream instead of covering it.
   */
  readonly element: HTMLElement;
  applySnapshot(message: DesktopSetLogMessage): void;
  /** Whether the Logs tab is shown: the main process follows the log file
   *  only while it is. */
  setActive(active: boolean): void;
}

/** Effect's level names as the rows this viewer paints. */
const LEVEL_PRESENTATION_KEY: Record<EntryLevel, DesktopLogLevel> = {
  TRACE: 'debug',
  DEBUG: 'debug',
  INFO: 'info',
  WARN: 'warn',
  ERROR: 'error',
  FATAL: 'error',
};
/** Whether a level read back from the file is one this build writes. */
const isEntryLevel = (level: string): level is EntryLevel =>
  Object.hasOwn(LEVEL_PRESENTATION_KEY, level);
const LOG_SUMMARY_MAX_LENGTH = 180;
/** The shared level looks, plus the partial line the file may end on. */
const LOG_LEVEL_PRESENTATION: Readonly<Record<DesktopLogLevel, LogLevelLook>> =
  {
    ...LOG_LEVEL_LOOK,
    unknown: { tone: 'neutral', glyph: 'file-lines', label: 'Partial' },
  };

const decodeDesktopLogLine = Schema.decodeUnknownResult(
  Schema.fromJsonString(DesktopLogLineSchema),
);

/**
 * Reads the redacted desktop log excerpt, one JSON entry per line. Severity and
 * time are fields the writer put there, so nothing is recovered from formatted
 * text; a line that does not parse — a truncated head, or output from a process
 * that wrote to the file directly — is kept verbatim as a partial row rather
 * than dropped. IDs derive from entry contents, so keyed details rows preserve
 * their expanded state across automatic refreshes.
 */
function parseDesktopLogEntries(text: string): DesktopLogEntry[] {
  const lines = normalizeLineEndings(text)
    .split('\n')
    .filter((line) => line.trim().length > 0);

  const duplicateIds = new Map<string, number>();
  return lines.map((raw) => {
    const parsed = decodeDesktopLogLine(raw);
    const line = Result.getOrUndefined(parsed);
    const message = line ? desktopLogLineText(line) : raw;

    // The same log line keeps the same row key across refreshes; a collision
    // takes the duplicate suffix below.
    const baseId = `desktop-log-${(Hash.string(raw) >>> 0).toString(36)}`;
    const duplicateCount = duplicateIds.get(baseId) ?? 0;
    duplicateIds.set(baseId, duplicateCount + 1);

    const timestamp = line?.timestamp;
    return {
      id: duplicateCount === 0 ? baseId : `${baseId}-${duplicateCount + 1}`,
      // A level this build does not write (a line from another writer) is
      // a partial row.
      level:
        line && isEntryLevel(line.level)
          ? LEVEL_PRESENTATION_KEY[line.level]
          : 'unknown',
      raw,
      summary:
        truncateSummary(message, LOG_SUMMARY_MAX_LENGTH) || '(no message)',
      timestamp: timestamp || undefined,
    };
  });
}

export function createLogsPane(): LogsPaneController {
  const container = document.createElement('div');
  container.className = 'desktop-log-host';

  let state: LogViewerState = {
    entries: [],
    status: 'loading',
    path: '',
  };
  let active = false;

  function requestSnapshot(): void {
    postToMain({ command: DESKTOP_LOG_COMMANDS.REQUEST_LOG });
  }

  function entryTemplate(entry: DesktopLogEntry): TemplateResult {
    const presentation = LOG_LEVEL_PRESENTATION[entry.level];
    return html`
      <wa-details
        class="desktop-log-entry"
        appearance="plain"
        icon-placement="start"
        data-level=${entry.level}
        role="listitem"
      >
        <div slot="summary" class="desktop-log-entry-summary">
          ${waIcon(statusGlyph(presentation), {
            className: `desktop-log-entry-level-icon tone-${presentation.tone}`,
            label: presentation.label,
            title: presentation.label,
          })}
          <time class="desktop-log-entry-time" datetime=${entry.timestamp ?? ''}
            >${
              entry.timestamp
                ? formatTimestamp(entry.timestamp)
                : 'Partial entry'
            }</time
          >
          <span class="truncate">${entry.summary}</span>
        </div>
        <pre class="desktop-log-entry-content">${entry.raw}</pre>
      </wa-details>
    `;
  }

  // role="status" lives on this permanently mounted wrapper — not on a node
  // that's created fresh per state — because assistive tech only reliably
  // announces content changing inside an already-present live region, not a
  // brand-new node that arrives with its content already populated.
  function logStatusContent(): TemplateResult | typeof nothing {
    if (state.entries.length > 0) return nothing;
    if (state.status === 'loading') {
      return renderLoadingState('Loading recent entries…');
    }
    return renderEmptyState({
      icon: WORKBENCH_KIND_META.logs.icon,
      title: 'No desktop log entries yet.',
      headingTag: 'h3',
      className: 'desktop-log-viewer-empty',
    });
  }

  function viewerTemplate(): TemplateResult {
    const action = (
      id: string,
      icon: IconName,
      label: string,
      onClick: () => void,
    ): TemplateResult =>
      renderIconActionButton({ id: `desktop-log-${id}`, icon, label, onClick });
    return html`
      <section class="desktop-log-viewer">
        <header class="desktop-log-viewer-header">
          <span class="desktop-log-path truncate" title=${state.path}
            >${state.path}</span
          >
          ${action('refresh', ACTION_ICON.refresh, 'Refresh', requestSnapshot)}
          ${action('copy', ACTION_ICON.copy, 'Copy', () =>
            postToMain({ command: DESKTOP_LOG_COMMANDS.COPY_LOG }),
          )}
          ${action('export', ACTION_ICON.export, 'Export', () =>
            postToMain({ command: DESKTOP_LOG_COMMANDS.EXPORT_LOG }),
          )}
          ${action(
            'folder',
            desktopCommandIcon(DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER),
            desktopCommandEntry(DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER).title,
            () =>
              postToMain({ command: DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER }),
          )}
        </header>
        <div
          class="desktop-log-viewer-list"
          role="list"
          aria-label="Recent desktop log entries"
        >
          <div role="status">${logStatusContent()}</div>
          ${repeat(
            state.entries.toReversed(),
            (entry) => entry.id,
            entryTemplate,
          )}
        </div>
      </section>
    `;
  }

  function rerenderViewer(): void {
    render(viewerTemplate(), container);
  }

  /** Shown, main pushes the log as its file changes; hidden, it stops. */
  function setActive(nextActive: boolean): void {
    if (active === nextActive) return;
    active = nextActive;
    postToMain({ command: DESKTOP_LOG_COMMANDS.FOLLOW_LOG, following: active });
  }

  function applySnapshot(message: DesktopSetLogMessage): void {
    state = {
      entries: parseDesktopLogEntries(message.log.text),
      status: 'ready',
      path: message.log.truncated
        ? `${message.log.path} (most recent entries)`
        : message.log.path,
    };
    rerenderViewer();
  }

  rerenderViewer();
  return { element: container, applySnapshot, setActive };
}
