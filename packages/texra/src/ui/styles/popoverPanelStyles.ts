import { css, type CSSResult } from 'lit';

/** Status popovers in the model picker and subscription meters. */
export const popoverPanelStyles: CSSResult = css`
  wa-popover {
    --arrow-size: 0;
    --max-width: var(--popover-panel-width);
  }

  wa-popover::part(body) {
    padding: 0;
    background: var(--menu-background);
    border-color: var(--menu-border);
    box-shadow: var(--wa-shadow-l), var(--surface-edge-highlight);
  }

  .popover-panel {
    width: min(var(--popover-panel-width), calc(100vw - 2 * var(--wa-space-m)));
    font-size: var(--font-size-sm);
  }

  .popover-panel-head {
    display: flex;
    align-items: center;
    gap: var(--wa-space-xs);
    padding: var(--wa-space-xs) var(--wa-space-s);
    border-block-end: var(--border-thin) solid var(--color-border);
  }
`;
