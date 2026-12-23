// Third-party imports
import { css } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

/**
 * Base log entry styles for log lines, banners, and common elements.
 */
export const logEntryStyles = css`
  /* Note: Component-specific :host and element layout styles should be defined
     in each component, not here. These styles are for content classes only. */

  .log-container {
    flex: 1 1 auto;
    width: 100%;
    padding-block: var(--message-gap);
    padding-inline: max(
      var(--conversation-gutter),
      calc((100% - var(--conversation-width)) / 2)
    );
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    font-family: var(--font-family);
    font-size: var(--font-size);
    position: relative;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  /* The scroll origin is the bottom. Keep the rows in a single block in
     reading order so the browser anchors the visible text as it grows.
     The auto margin keeps a short conversation at the top. */
  .log-container:not(.terminal) {
    display: flex;
    flex-direction: column-reverse;
  }

  .log-rows {
    flex: none;
    min-width: 0;
    margin-block-end: auto;
  }

  .log-line {
    line-height: var(--line-height-normal);
    margin: 0;
    padding: var(--wa-space-3xs) 0;
    display: block;
    ${preservedTextDeclarations}
    content-visibility: auto;
    contain-intrinsic-size: auto 24px;
  }

  .log-line--render-error {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    margin: var(--wa-space-2xs) 0;
    background: var(--wa-color-warning-fill-quiet);
    border: var(--border-thin) solid var(--wa-color-warning-border-quiet);
    border-radius: var(--border-radius);
    color: var(--color-warning);
    font-style: italic;
  }

  .log-reveal-row {
    display: flex;
    justify-content: center;
    margin: var(--wa-space-2xs) 0;
  }

  .render-error-icon {
    font-style: normal;
    flex-shrink: 0;
  }

  .log-entry-content {
    padding: var(--wa-space-2xs) 0 var(--wa-space-2xs);
    overflow: visible;
  }

  .memory-path {
    color: var(--color-text-secondary);
  }

  .memory-path wa-icon {
    margin-inline-end: var(--wa-space-2xs);
  }

  .memory-path .file-source {
    font-size: var(--font-size-caption);
  }

  /* Web search result styles */
  .detail-list {
    list-style: none;
    margin: var(--wa-space-2xs) 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: var(--wa-space-3xs);
  }

  /* Note: .details-summary base styles are in commonViewStyles */

  .banner-content-copy {
    min-width: 0;
    padding: 0 var(--wa-space-3xs);
    opacity: var(--opacity-hover-reveal);
    margin-inline-start: auto;
    cursor: pointer;
  }

  .details-summary:hover .banner-content-copy,
  .banner-details:focus-within .banner-content-copy,
  .banner-content-copy:focus-visible {
    opacity: var(--opacity-full);
  }

  .banner-content-copy.copy-success {
    opacity: var(--opacity-full);
  }

  .timestamp {
    color: var(--color-text-secondary);
  }

  /* Per-level log icons. Font Awesome glyphs render in currentColor, so each
     level sets its own color to keep the severity readable at a glance. */
  .log-level-icon {
    font-size: var(--font-size);
    vertical-align: -0.1em;
  }

  .log-level-icon--error {
    color: var(--color-error);
  }

  .log-level-icon--warn {
    color: var(--color-warning);
  }

  .log-level-icon--info {
    color: var(--wa-color-icon-info);
  }

  .log-level-icon--debug {
    color: var(--color-text-secondary);
  }

  .message-warn {
    color: var(--color-warning);
  }

  .message-error {
    color: var(--color-error);
  }

  .message-debug {
    color: var(--wa-color-text-preformat);
  }

  .message-info {
    color: var(--wa-color-text-normal);
  }

  .banner-details {
    margin: 0 0 var(--message-gap);
    content-visibility: auto;
    contain-intrinsic-size: auto 40px;
  }

  /* An answer holds most of a long task's elements. Its meta line starts
     left of the text, outside the box a contained element paints in. */
  .assistant-message {
    content-visibility: auto;
    contain-intrinsic-size: auto 200px;
    overflow-clip-margin: var(--wa-space-2xs);
  }

  /* The content's reset and the header's padding come from
     commonViewStyles, which every consumer of this sheet loads first. Only
     the compact header height is specific to log banners. */
  wa-details.banner-details::part(header) {
    min-height: 26px;
  }

  .details-summary {
    gap: var(--wa-space-xs);
    min-width: 0;
    ${detailTextDeclarations}
  }

  .details-summary > .icon {
    color: var(--color-text-secondary);
  }

  .banner-content {
    margin: 0;
  }

  .banner-content--model {
    color: var(--wa-color-text-normal);
    font-size: var(--font-size-reading);
    line-height: var(--line-height-reading);
  }

  .banner-content--thinking {
    border-inline-start: var(--border-thin) solid var(--color-border);
    padding-inline-start: var(--wa-space-s);
    color: var(--color-text-secondary);
  }

  .banner-content--thinking p {
    white-space: pre-line;
  }

  /* Keep the newest lines in view as the thought grows. One flex child
     keeps reading and selection order intact, including when scrolling up. */
  .live-thought {
    display: flex;
    flex-direction: column-reverse;
    max-block-size: min(8lh, 30vh);
    overflow-y: auto;
  }
  .live-thought > div {
    flex: none;
  }

  /* Raw streamed text has no <p>/<br> tags to carry line breaks (unlike the
     markdown-rendered content this class normally wraps), so preserve them.
     Unlike .log-line, this text is actively being read while it grows, so
     prefer breaking at word boundaries (break-word) over .log-line's
     overflow-wrap: anywhere — mid-word breaks are more disruptive mid-stream.
     Double-class selector on purpose: .banner-content--model (shared
     markdown sheet, adopted later) sets white-space: normal at the same
     0,1,0 specificity, and stylesheet order handed it the tie - collapsing
     every newline in streaming Assistant text. 0,2,0 wins regardless of
     sheet order; the element always carries both classes. */
  .banner-content.banner-content--streaming {
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }

  /* Each block retains its final newline. Inline blocks give the browser
     independent lines to lay out without adding breaks to the copied text. */
  .banner-content--streaming > span {
    display: inline-block;
    width: 100%;
    vertical-align: top;
  }

  /* Terminal-style output: monospace font, tighter spacing, no log bullets.
     Applied to runs that proxy raw process output (e.g. bash child runs)
     so their stdout/stderr reads like a terminal instead of a logger. */
  .log-container.terminal {
    font-family: var(--wa-font-family-mono);
    font-size: var(--wa-editor-font-size);
    background-color: var(--wa-color-terminal-background);
    color: var(--wa-color-terminal-foreground);
    padding-block: var(--wa-space-xs);
    /* <terminal-output> fills this box and scrolls inside its own viewport;
       the outer container must not add a second scrollbar. */
    overflow: hidden;
  }

  @container (max-width: 640px) {
    .log-container {
      padding-inline: var(--conversation-gutter);
    }
  }
`;

/**
 * Collapsing rules for the `<context-management>` banner. It renders in its
 * own shadow root, where the class-scoped `.banner-details` rule in this
 * sheet cannot reach, so it loads this block alongside its own `wa-details`
 * margin.
 */
export const bannerDetailsWaDetailsStyles = css`
  wa-details {
    content-visibility: auto;
    contain-intrinsic-size: auto 40px;
  }
`;
