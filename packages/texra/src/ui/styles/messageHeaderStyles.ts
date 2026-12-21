import { css } from 'lit';

import { captionDeclarations } from './commonViewStyles';
import { smallIconBoxDeclarations } from './controlStyles';
import { panelHeaderStyles, panelContentStyles } from './surfaceStyles';

/** Author and time form one reading group; actions share the trailing edge. */
export const messageHeaderStyles = css`
  .message-header {
    display: flex;
    align-items: center;
    gap: var(--wa-space-xs);
    min-height: var(--height-control-compact);
    padding: 0;
    min-width: 0;
  }
  .message-label {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: var(--wa-space-xs);
    min-width: 0;
    font-size: var(--font-size);
    font-weight: var(--font-weight-medium);
    color: var(--wa-color-text-normal);
  }
  .message-label > wa-icon {
    ${smallIconBoxDeclarations}
  }
  .message-timestamp {
    flex: none;
    margin-inline-end: auto;
    text-align: start;
    line-height: var(--line-height-tight);
    font-size: var(--font-size-caption);
    font-variant-numeric: tabular-nums;
    color: var(--color-text-secondary);
    white-space: nowrap;
  }
  /* A formatter's Copy is a light-DOM <copy-button> laid out as its button. */
  .message-header > copy-button > .banner-content-copy {
    flex: none;
    margin: 0;
    padding: 0;
    opacity: 1;
  }
  .message-copy::part(base) {
    min-height: var(--height-control-compact);
    padding: 0 var(--wa-space-xs);
    border-radius: var(--control-radius);
    font-size: var(--font-size-caption);
    font-weight: var(--font-weight-normal);
    color: var(--color-text-secondary);
  }
`;

/**
 * The line under a message: its time and its actions. It takes no space
 * from reading, so it shows only while its message is pointed at or
 * focused; the newest answer keeps it.
 */
export const messageMetaStyles = css`
  .message-meta {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    min-height: var(--height-control-compact);
    margin-block-start: var(--wa-space-3xs);
    opacity: var(--opacity-hover-reveal);
    transition: opacity var(--transition-fast);
  }
  :is(.assistant-message, .user-message):is(:hover, :focus-within)
    > .message-meta,
  .assistant-message:last-child > .message-meta {
    opacity: var(--opacity-full);
  }
  /* The first glyph, not its button, starts on the answer's text edge. */
  .assistant-message > .message-meta {
    margin-inline-start: calc(-1 * var(--wa-space-2xs));
  }
  .message-meta > .message-timestamp {
    margin-inline: var(--wa-space-2xs);
  }
  .message-meta .banner-content-copy {
    margin: 0;
    opacity: var(--opacity-full);
  }
`;

/** Disclosure geometry for an error message with details. */
export const messageDisclosureStyles = css`
  wa-details.message-disclosure::part(summary) {
    width: 100%;
    min-width: 0;
  }
  .message-disclosure > .message-header {
    width: 100%;
    padding: 0;
  }
  wa-details.message-disclosure::part(header) {
    ${panelHeaderStyles}
    display: grid;
    grid-template-columns: minmax(0, 1fr) var(--height-control-compact);
    gap: var(--wa-space-3xs);
  }
  wa-details.message-disclosure::part(icon) {
    display: grid;
    place-items: center;
    width: var(--height-control-compact);
    height: var(--height-control-compact);
    margin: 0;
    ${captionDeclarations}
    border-radius: var(--control-radius);
  }
  wa-details.message-disclosure:hover::part(icon),
  wa-details.message-disclosure:focus-within::part(icon) {
    background: var(--surface-hover);
  }
  wa-details.message-disclosure::part(content) {
    ${panelContentStyles}
  }
`;
