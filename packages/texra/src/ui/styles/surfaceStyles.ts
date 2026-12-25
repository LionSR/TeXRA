import { css } from 'lit';

/** The line-change chip `buildLineChangeStats` draws, wherever it sits. */
export const lineChangeStatsStyles = css`
  .file-stats {
    display: inline-flex;
    gap: var(--wa-space-2xs);
    flex-shrink: 0;
    white-space: nowrap;
    font-size: var(--font-size);
    font-variant-numeric: tabular-nums;
  }

  .file-stats > .added {
    color: var(--color-diff-added);
  }

  .file-stats > .removed {
    color: var(--color-diff-removed);
  }
`;

/** Shared frame for messages, requests, notices, and expandable log entries. */
export const panelFrameStyles = css`
  box-sizing: border-box;
  min-width: 0;
  border: var(--border-thin) solid var(--color-border);
  border-radius: var(--panel-radius);
  background: var(--wa-color-surface-lowered);
  color: var(--wa-color-text-normal);
`;

export const panelHeaderStyles = css`
  box-sizing: border-box;
  min-height: var(--height-control);
  padding: var(--panel-padding-block) var(--panel-padding-inline);
`;

export const panelContentStyles = css`
  padding: 0 var(--panel-padding-inline) var(--panel-padding-block);
`;

/** One reading measure for transcript-adjacent panels and notices. */
export const readingColumnStyles = css`
  width: min(
    var(--conversation-width),
    calc(100% - 2 * var(--conversation-gutter))
  );
  min-width: 0;
  margin-inline: auto;
  box-sizing: border-box;

  @container (max-width: 520px) {
    width: min(var(--conversation-width), calc(100% - 2 * var(--wa-space-s)));
  }
`;

/** The notice `renderNotice` (wa/notice.ts) draws, on the panel scale, its
 *  icon centred on the first line. */
export const noticeStyles = css`
  wa-callout {
    ${panelFrameStyles}
    padding: var(--panel-padding-block) var(--panel-padding-inline);
    font-size: var(--font-size);
    line-height: var(--line-height-normal);
  }

  wa-callout::part(message) {
    min-width: 0;
    padding: 0;
    overflow-wrap: anywhere;
  }

  wa-callout::part(icon) {
    align-self: start;
    display: grid;
    place-items: center;
    font-size: var(--font-size-icon);
    padding: 0;
    margin-block-start: calc(
      (var(--font-size) * var(--line-height-normal) - var(--font-size-icon)) / 2
    );
    margin-inline-end: var(--wa-space-xs);
  }

  wa-callout > [slot='icon'] {
    margin: 0;
  }

  .notice-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-xs) var(--wa-space-s);
  }

  .notice-text {
    flex: 1 1 16rem;
    min-width: 0;
    text-wrap-style: pretty;
  }

  .notice-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-xs);
  }
`;
