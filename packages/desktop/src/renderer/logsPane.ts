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

/** One line of the desktop log file: a log entry as JSON, its level in
 *  Effect's own names (`WARN`, `ERROR`, ...). */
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
 * Reads the redacted log excerpt, one JSON entry per line. A line that does not
 * parse is kept as it is, as a partial row. IDs derive from the contents, so an
 * open row stays open across refreshes.
 */
function parseDesktopLogEntries(text: string): DesktopLogEntry[] {
  const lines = normalizeLineEndings(text)
    .split('\n')
    .filter((line) => line.trim().length > 0);

  const duplicateIds = new Map<string, number>();
  return lines.map((raw) => {
    const line = Result.getOrUndefined(decodeDesktopLogLine(raw));
    const message = line
      ? [entryLine(line), ...entryDetail(line)].join('\n')
      : raw;
    const baseId = `desktop-log-${(Hash.string(raw) >>> 0).toString(36)}`;
    const duplicateCount = duplicateIds.get(baseId) ?? 0;
    duplicateIds.set(baseId, duplicateCount + 1);

    return {
      id: duplicateCount === 0 ? baseId : `${baseId}-${duplicateCount + 1}`,
      level:
        line && isEntryLevel(line.level)
          ? LEVEL_PRESENTATION_KEY[line.level]
          : 'unknown',
      raw,
      summary: truncateSummary(message, 180) || '(no message)',
      timestamp: line?.timestamp || undefined,
    };
  });
}

/** The Logs tab's viewer, one element every project's tab shows in turn. */
export function createLogsPane() {
  const container = document.createElement('div');
  container.className = 'desktop-log-host';

  /** Undefined until main sends the log. */
  let entries: readonly DesktopLogEntry[] | undefined;
  /** The log file's path, redacted, and whether only its end is shown. */
  let path = '';
  let active = false;

  function entryTemplate(entry: DesktopLogEntry): TemplateResult {
    const presentation = LOG_LEVEL_PRESENTATION[entry.level];
    // An ISO timestamp, shown in UTC to the second; an unparsable one as is.
    const millis = Date.parse(entry.timestamp ?? '');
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
              Number.isFinite(millis)
                ? formatUtcSecond(millis)
                : (entry.timestamp ?? 'Partial entry')
            }</time
          >
          <span class="truncate">${entry.summary}</span>
        </div>
        <pre class="desktop-log-entry-content">${entry.raw}</pre>
      </wa-details>
    `;
  }

  function viewerTemplate(): TemplateResult {
    const action = (
      id: string,
      icon: IconName,
      label: string,
      command:
        | typeof DESKTOP_LOG_COMMANDS.REQUEST_LOG
        | typeof DESKTOP_LOG_COMMANDS.COPY_LOG
        | typeof DESKTOP_LOG_COMMANDS.EXPORT_LOG
        | typeof DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER,
    ): TemplateResult =>
      renderIconActionButton({
        id: `desktop-log-${id}`,
        icon,
        label,
        onClick: () => postToMain({ command }),
      });
    return html`
      <section class="desktop-log-viewer">
        <header class="desktop-log-viewer-header">
          <span class="desktop-log-path truncate" title=${path}>${path}</span>
          ${action(
            'refresh',
            ACTION_ICON.refresh,
            'Refresh',
            DESKTOP_LOG_COMMANDS.REQUEST_LOG,
          )}
          ${action(
            'copy',
            ACTION_ICON.copy,
            'Copy',
            DESKTOP_LOG_COMMANDS.COPY_LOG,
          )}
          ${action(
            'export',
            ACTION_ICON.export,
            'Export',
            DESKTOP_LOG_COMMANDS.EXPORT_LOG,
          )}
          ${action(
            'folder',
            desktopCommandIcon(DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER),
            desktopCommandEntry(DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER).title,
            DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER,
          )}
        </header>
        <div
          class="desktop-log-viewer-list"
          role="list"
          aria-label="Recent desktop log entries"
        >
          <!-- Always mounted: a live region that arrives with its content is
               not reliably announced. -->
          <div role="status">
            ${
              !entries
                ? renderLoadingState('Loading recent entries…')
                : entries.length === 0
                  ? renderEmptyState({
                      icon: WORKBENCH_KIND_META.logs.icon,
                      title: 'No desktop log entries yet.',
                      headingTag: 'h3',
                      className: 'desktop-log-viewer-empty',
                    })
                  : nothing
            }
          </div>
          ${repeat(
            entries?.toReversed() ?? [],
            (entry) => entry.id,
            entryTemplate,
          )}
        </div>
      </section>
    `;
  }

  const draw = () => render(viewerTemplate(), container);
  draw();
  return {
    element: container,

    applySnapshot({ log }: DesktopSetLogMessage): void {
      entries = parseDesktopLogEntries(log.text);
      path = log.truncated ? `${log.path} (most recent entries)` : log.path;
      draw();
    },

    /** Whether the Logs tab is shown: main pushes the log as its file changes
     *  only while it is. */
    setActive(following: boolean): void {
      if (active === following) return;
      active = following;
      postToMain({ command: DESKTOP_LOG_COMMANDS.FOLLOW_LOG, following });
    },
  };
}
