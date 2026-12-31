// Third-party imports
import { css } from 'lit';
import {
  messageHeaderStyles,
  messageDisclosureStyles,
  messageMetaStyles,
} from '@ui/styles/messageHeaderStyles';
import { panelFrameStyles } from '@ui/styles/surfaceStyles';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

/**
 * Tool-use section styles for tool calls, diffs, etc.
 */
export const toolUseStyles = css`
  ${messageHeaderStyles}
  ${messageDisclosureStyles}
  ${messageMetaStyles}
  .tool-use-section {
    margin: var(--wa-space-2xs) 0;
  }

  .tool-use-section :is(pre, .run-id) {
    margin: 0;
    font-family: var(--wa-font-family-mono);
  }

  .tool-use-title {
    flex: 1;
    white-space: normal;
    overflow-wrap: anywhere;
    min-width: 0;
    user-select: text;
    cursor: text;
  }

  /* Allow selecting text in error/banner labels (overrides summary's user-select: none) */
  .details-summary .label {
    user-select: text;
    cursor: text;
  }

  .tool-use-sublabel {
    margin-inline-end: var(--wa-space-2xs);
    font-weight: var(--font-weight-medium);
    ${detailTextDeclarations}
  }

  /* Single-line facts the model carries beside the output block. */
  .tool-exit-code {
    color: var(--color-error);
    font-size: var(--font-size);
  }

  .tool-no-output {
    ${detailTextDeclarations}
  }

  :is(.tool-use-error, .banner-details--error) > .details-summary > wa-icon {
    color: var(--tone-color);
  }

  .banner-details--error :is(.message-label, .label) {
    flex: 1;
    min-width: 0;
    color: var(--wa-color-text-normal);
    font-weight: var(--font-weight-medium);
    overflow-wrap: anywhere;
  }

  .banner-details--error .error-reason {
    display: block;
    ${detailTextDeclarations}
    font-weight: var(--font-weight-normal);
  }

  .banner-details--error .message-label > .icon {
    color: var(--tone-color);
  }

  wa-details.banner-details--error::part(base) {
    ${panelFrameStyles}
  }

  .banner-content--error {
    padding: 0;
  }

  /* An answer is its text on the page: no author line, no frame. */
  .assistant-message > .banner-content {
    padding: 0;
  }

  .banner-content--error .error-details {
    margin: 0;
    padding: 0;
    background: transparent;
    ${detailTextDeclarations}
    font-family: var(--wa-font-family-mono);
    line-height: var(--line-height-normal);
    ${preservedTextDeclarations}
  }

  /* The state's colour is its icon's: a sentence in it reads as a link. */
  .tool-use-in-progress > .details-summary > wa-spinner {
    color: var(--tone-color);
  }

  /* An open call on an interrupted run: stopped, waiting for Resume. */
  .tool-use-interrupted > .details-summary :is(wa-icon, .tool-interrupted) {
    color: var(--tone-color);
  }

  .tool-interrupted {
    font-size: var(--font-size);
    margin-inline-start: var(--wa-space-xs);
  }

  :is(.tool-user-feedback, .tool-error-content, .tool-output-full) {
    ${preservedTextDeclarations}
  }

  :is(.tool-user-feedback, .tool-error-content) {
    ${panelFrameStyles}
    padding: var(--panel-padding-block) var(--panel-padding-inline);
  }

  /* The person's own words, not code. */
  .tool-use-section > .tool-user-feedback {
    font-family: inherit;
  }

  .tool-output-full {
    max-height: 300px;
    overflow: auto;
  }

  .tool-output-terminal {
    display: block;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    border-radius: var(--border-radius);
    overflow: hidden;
    background: var(--wa-color-surface-default);
    border: var(--border-thin) solid var(--color-border);
  }

  /* A tool call or a thought is one quiet line that opens in place: icon,
     what it did, what to. Consecutive lines sit close; the gap to a
     message is the transcript's. */
  /* The row's box is what its painting is clipped to, so the hover fill's
     reach past the text column is its own padding. */
  wa-details.activity-row {
    margin: 0 calc(-1 * var(--wa-space-xs));
    padding-inline: var(--wa-space-xs);
  }

  wa-details.activity-row::part(header):focus-visible {
    outline-offset: calc(-1 * var(--focus-ring-width));
  }

  /* The same line with nothing to open (buildActivityLine). */
  .activity-line > .details-summary {
    cursor: default;
    min-height: var(--height-control-compact);
  }

  .activity-row + :not(.activity-row) {
    margin-block-start: var(--message-gap);
  }

  wa-details.activity-row::part(header) {
    flex-direction: row;
    justify-content: flex-start;
    gap: var(--wa-space-2xs);
    margin-inline: calc(-1 * var(--wa-space-xs));
    padding: 0 var(--wa-space-xs);
    border-radius: var(--control-radius);
  }

  wa-details.activity-row::part(header):hover {
    background: var(--surface-hover);
  }

  /* The chevron follows the line and shows once the row is pointed at,
     focused or open. */
  wa-details.activity-row::part(icon) {
    font-size: var(--font-size-caption);
    opacity: var(--opacity-hover-reveal);
  }

  wa-details.activity-row:is([open], :hover, :focus-within)::part(icon) {
    opacity: var(--opacity-full);
  }

  wa-details.activity-row::part(content) {
    padding: var(--wa-space-3xs) 0 var(--wa-space-xs)
      calc(var(--font-size-icon) + var(--wa-space-xs));
  }

  /* A spinner takes its icon's column, so running lines stay aligned. */
  .activity-row > .details-summary > .icon {
    flex: 0 0 var(--font-size-icon);
    width: var(--font-size-icon);
  }

  /* A glyph's box is wider than that column; the text beside it still
     starts where the opened content does. */
  .activity-row > .details-summary > wa-icon {
    margin-inline-end: calc(var(--font-size-icon) - 1.25em);
  }

  /* A finished turn's work: the line between a message and its answer,
     ruled off from the answer under it. Its content is the turn's own
     lines, so it takes no indent. */
  wa-details.work-fold {
    margin-block-end: var(--message-gap);
  }

  /* Inside the padding, so the rule is as wide as the text it closes. */
  wa-details.work-fold::after {
    content: '';
    display: block;
    border-block-end: var(--border-thin) solid var(--color-border);
  }

  wa-details.work-fold::part(content) {
    padding-inline-start: 0;
  }

  .tool-run-failed {
    color: var(--tone-color);
    font-size: var(--font-size-caption);
  }

  .summary-detail {
    color: var(--wa-color-text-normal);
  }

  /* Diff styles */
  .diff-add {
    color: var(--color-diff-added);
  }

  .diff-remove {
    color: var(--color-diff-removed);
  }

  .diff-hunk {
    color: var(--color-diff-modified);
  }

  .edit-diff-container {
    display: flex;
    flex-direction: column;
  }

  .diff-inline-view {
    padding-block: var(--wa-space-2xs);
    ${preservedTextDeclarations}
    line-height: var(--line-height-normal);
  }

  :is(.diff-inline-del, .diff-inline-add) {
    border-radius: var(--border-radius);
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
  }

  .diff-inline-del {
    background-color: var(--wa-color-diff-removed);
    color: var(--color-diff-removed);
    text-decoration: line-through;
  }

  .diff-inline-add {
    background-color: var(--wa-color-diff-inserted);
    color: var(--color-diff-added);
  }
`;
