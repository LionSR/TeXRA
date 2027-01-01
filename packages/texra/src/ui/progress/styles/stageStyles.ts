// Third-party imports
import { css } from 'lit';
import { panelFrameStyles } from '@ui/styles/surfaceStyles';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

/** StageList's own sheet: its host, the collapsible sections, a script
 *  stage's container, and the way back to the newest row. */
export const stageStyles = css`
  :host {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    contain: layout style paint;
  }

  .stage-header {
    ${panelFrameStyles}
    padding: var(--panel-padding-block) var(--panel-padding-inline);
    margin: var(--wa-space-2xs) 0;
    cursor: pointer;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
  }

  .stage-content {
    padding-inline-start: var(--wa-space-xs);
    border-inline-start: var(--border-thin) solid
      color-mix(in srgb, var(--wa-color-tabs-border) 60%, transparent);
  }

  .stage-status-icon {
    display: inline-flex;
    margin-inline-end: var(--wa-space-2xs);
    color: var(--tone-color);
  }

  /* Phase labels may come from workflow plans, so let long or untranslated
     values wrap instead of forcing the status and timestamp off-screen. */
  .stage-title {
    min-inline-size: 0;
    overflow-wrap: anywhere;
    font-weight: var(--font-weight-medium);
    flex-grow: 1;
  }

  .stage-time {
    ${detailTextDeclarations}
    font-variant-numeric: tabular-nums;
    margin-inline-start: var(--wa-space-2xs);
  }

  :is(.stage-start-time, .stage-duration) {
    margin-inline-end: var(--wa-space-2xs);
  }

  .stage {
    content-visibility: auto;
    contain-intrinsic-size: auto 200px;
  }

  /* A section's frame and padding are its header's (.stage-header), and its
     content is set in by the connector (.stage-content). */
  wa-details.stage::part(header) {
    padding: 0;
    gap: var(--wa-space-2xs);
  }

  wa-details.stage::part(content) {
    padding: 0;
  }

  .stage-content > :is(.log-line, .banner-details) {
    margin-inline-start: var(--wa-space-2xs);
  }

  /* The scroll back to the newest row eases, unless motion is reduced. */
  .log-container {
    scroll-behavior: smooth;
  }

  /* Centred over the end of the list; the host is its containing block. */
  .jump-latest {
    position: absolute;
    inset-block-end: var(--wa-space-s);
    inset-inline: 0;
    margin-inline: auto;
    inline-size: fit-content;
    z-index: var(--layer-sticky);
  }
`;
