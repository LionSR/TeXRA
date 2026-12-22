/**
 * Message-style formatters for user messages, errors, progress status, and
 * plain log lines. Every one of them paints a `TranscriptRow` — the error
 * detail set and the status summary are the row's, not this layer's.
 *
 * Uses Lit templates for declarative DOM construction.
 */

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/details/details.js';

// Side-effect import to register the <user-message> custom element
import '@ui/progress/components/UserMessage';

// Third-party imports - Lit template utilities
import { html, type TemplateResult } from 'lit';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';

// Local imports - shared schemas and utilities
import { LOG_LEVEL_LOOK } from '@ui/copy/logLevels';
import { messageSenderHeading } from '@ui/copy/messageSender';
import { errorRowText } from '@ui/copy/modelAccess';
import { statusGlyph } from '@ui/copy/runStatus';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import type { ConversationOrigin } from '@ui/progress/sessionSurfaces';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import type { IconName } from '@ui/wa/iconNames';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Local imports - formatter helpers
import { formatDisplayTimestamp, messageTimestamp } from '../timestampUtils';
import {
  buildDetailsCard,
  buildDetailsSummary,
  SUMMARY_DETAIL_MAX_CHARS,
  wrapInPre,
} from '../htmlBuilders';
import { renderMarkdownHtml } from '../markdownRenderer';
import type { LogLevel, RunView } from '@texra-ai/worldline/schemas';
import type {
  ErrorRow,
  LogRow,
  MessageSender,
  ProgressStatusRow,
  UserRow,
} from '@texra-ai/worldline/transcript';

/** Level-decorated icon shared by the progress-status and default formatters;
 *  its colour comes from the `log-level-icon--{level}` classes in logEntryStyles. */
function buildLevelIcon(level: LogLevel): TemplateResult {
  return waIcon(LOG_LEVEL_LOOK[level].icon, {
    className: `log-level-icon log-level-icon--${level}`,
    label: level === 'error' || level === 'warn' ? level : undefined,
  });
}

/** A log line's leading cell: its level icon, then its time of day when
 *  `withTime`; the full moment is its tooltip. */
function logLineTimestamp(
  timestamp: number,
  level: LogLevel,
  withTime: boolean,
): TemplateResult {
  const { timeDisplay, tooltipTimestamp } = formatDisplayTimestamp(
    new Date(timestamp),
  );
  const levelIcon = buildLevelIcon(level);
  // prettier-ignore
  return html`<span class="timestamp" title=${tooltipTimestamp}>${withTime ? html`${levelIcon} [${timeDisplay}]` : levelIcon}</span>`;
}

const SENDER_ICON = {
  run: 'reply',
  self: 'clock',
} as const satisfies Record<MessageSender['kind'], IconName>;

/** A message a run received, as one line under its sender's heading; the
 *  `result` of the job that sent it opens in place. */
export function formatReceivedMessage(
  received: string,
  sender: MessageSender,
  result?: () => TemplateResult,
): TemplateResult {
  const text = received.trim();
  return formatMessageLine({
    iconName: SENDER_ICON[sender.kind],
    label: messageSenderHeading(sender, text),
    text,
    result,
  });
}

/** The two runs of a message, for its line to name and to open the one whose
 *  conversation it is not shown in. */
export interface MessageRuns {
  readonly from: RunView;
  readonly to: RunView;
  readonly opens: 'from' | 'to';
  readonly historyId: string;
  /** What the app's own agent is called where it answers as a bot. */
  readonly bot?: string;
}

/** A message between two runs, in either one's conversation: one line, as a
 *  tool call is, with who sent it, who it went to and how it starts. */
export function formatMessageBetween(
  id: string,
  sent: string,
  { from, to, opens, historyId, bot }: MessageRuns,
): TemplateResult {
  const text = sent.trim();
  const byAgent = from.identity.kind === 'agent';
  const name = (run: RunView) =>
    bot &&
    byAgent &&
    run.launch === null &&
    run.identity.kind === 'agent' &&
    !run.identity.tool
      ? bot
      : run.label;
  // Names are distinct in one conversation; two tasks can share theirs.
  const sameName = name(from) === name(to);
  const shown = (run: RunView) => (sameName ? run.title : name(run));
  const other = opens === 'from' ? from : to;
  return formatMessageLine({
    iconName: byAgent ? 'robot' : SENDER_ICON.run,
    label: byAgent
      ? `${shown(from)} → ${shown(to)}`
      : messageSenderHeading(
          { kind: 'run', runId: from.id, label: from.label },
          text,
        ),
    text,
    open: renderIconActionButton({
      id: `open-${id}`,
      icon: 'arrow-right',
      label: `Open ${shown(other)}`,
      onClick: (event) => {
        // The line's own click opens the message; this opens the run.
        event.stopPropagation();
        event.currentTarget?.dispatchEvent(
          SessionUiEvents.surface({
            kind: 'select',
            runId: other.id,
            target: { historyId, createdAt: other.createdAt },
          }),
        );
      },
    }),
  });
}

const markdownBody = (text: string): TemplateResult =>
  html`<div class="banner-content markdown-content log-entry-content">
    ${
      // renderMarkdownHtml uses MarkdownIt with html:false.
      unsafeHTML(renderMarkdownHtml(text))
    }
  </div>`;

/** A message as one line: who it is between, then how it starts. It opens in
 *  place, to `body`, when it says more than the line holds, or has a `result`
 *  to show. */
export function formatMessageLine({
  iconName,
  label = '',
  text,
  open,
  body = markdownBody,
  result,
}: {
  readonly iconName: IconName;
  readonly label?: string;
  readonly text: string;
  readonly open?: TemplateResult;
  readonly body?: (text: string) => TemplateResult;
  readonly result?: () => TemplateResult;
}): TemplateResult {
  const [head = ''] = text.split('\n', 1);
  const summary = buildDetailsSummary({
    iconName,
    label,
    labelClass: 'tool-use-title',
    detail: head,
    extraContent: open,
  });
  const fits = head === text && head.length <= SUMMARY_DETAIL_MAX_CHARS;
  if (fits && !result)
    return html`<div class="activity-row run-message">${summary}</div>`;
  return buildDetailsCard({
    summary,
    body: () =>
      result ? html`${fits ? '' : wrapInPre(text)}${result()}` : body(text),
    classes: { 'activity-row': true },
  });
}

/** A received message or a person's own message. */
export function formatUserMessageTemplate(
  row: UserRow,
  origin?: ConversationOrigin,
): TemplateResult {
  if (row.sender !== undefined)
    return formatReceivedMessage(row.text.full, row.sender);
  return html`<user-message .row=${row} .origin=${origin}></user-message>`;
}

/** Format progress status entry as TemplateResult. */
export function formatProgressStatusTemplate(
  row: ProgressStatusRow,
): TemplateResult {
  const { level, timestamp } = row;
  const summaryText = row.summary.full;

  // prettier-ignore
  return html`<div
    ><div class="log-line">${logLineTimestamp(timestamp, level, true)} <span class=${`message-${level}`}>${summaryText}</span></div></div>`;
}

/**
 * Format error message as TemplateResult. The detail field set and its display
 * order are the row's, and a model failure reads in the app's words
 * (`errorRowText`).
 */
export function formatErrorTemplate(row: ErrorRow): TemplateResult {
  const { timestamp } = row;

  const worded = errorRowText(row);
  const summaryText = worded.summary;
  const detailText = worded.detailText.full;
  const hasDetails = row.details.length > 0;
  const rawContent = detailText || summaryText;

  // Do not expose a disclosure control when the row has nothing to reveal.
  // The level icon supplies a non-color error cue for the static row.
  if (!hasDetails) {
    // prettier-ignore
    return html`<div class="log-line">${logLineTimestamp(timestamp, 'error', true)} <span class="message-error">${summaryText}</span></div>`;
  }

  // Build modular template parts to avoid overly long single-line templates.
  // prettier-ignore
  const detailTemplate = html`<pre class="error-details">${detailText}</pre>`;
  // prettier-ignore
  const contentTemplate = html`<div class="banner-content log-entry-content banner-content--error">${detailTemplate}</div>`;
  // prettier-ignore
  const labelSpan = html`<span class="label">${summaryText}</span>`;
  // prettier-ignore
  const copyButton = html`<copy-button .text=${rawContent} .label=${'Copy error details'} .look=${'labeled'}></copy-button>`;
  // prettier-ignore
  const summaryTemplate = html`<div slot="summary" class="details-summary message-header"><span class="message-label">${waIcon(statusGlyph({ tone: 'danger' }), { className: 'icon' })}${labelSpan}</span>${messageTimestamp(timestamp)}${copyButton}</div>`;
  // prettier-ignore
  return html`<wa-details appearance="plain" icon-placement="end" class="banner-details banner-details--error tone-danger message-disclosure">${summaryTemplate}${contentTemplate}</wa-details>`;
}

/** Format a plain log line as TemplateResult. */
export function formatDefaultLogMessageTemplate(row: LogRow): TemplateResult {
  const { level, timestamp } = row;
  const text = row.text.full;

  // prettier-ignore
  return html`<div
      class="log-line"
    >${logLineTimestamp(timestamp, level, false)} <span class=${`message-${level}`}>${text}</span></div>`;
}
