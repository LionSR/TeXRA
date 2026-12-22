// Third-party imports
import { css } from 'lit';

/** Styles for the <run-tabs> list container. */
export const runTabsContainerStyles = css`
  :host {
    contain: layout style paint;
    display: flex;
    flex-direction: column;
    flex: 1;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    min-height: 0;
    overflow: hidden;
  }

  /*
   * No own border-left: the single separator between this rail and the
   * conversation is owned by the host layout — the wa-split-panel divider
   * in the extension Progress view, and the desktop-rail border-right in
   * the desktop shell. Drawing one here too produced a doubled seam.
   */
  .tabs {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    font-size: var(--font-size);
    height: 100%;
    overflow: hidden;
    background-color: var(--wa-color-surface-lowered);
  }

  .tabs-content {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    min-height: 0;
    scrollbar-width: thin;
  }

  .tabs-content > div {
    min-width: 0;
    max-width: 100%;
    overflow-x: hidden;
  }

  /* Recursive child stream nesting — indentation alone carries the
     hierarchy (child rows also render a nested-run chevron). */
  /* The task that holds the run on screen, as one card where a list asks
     for it (the rail sets the properties). */
  .run-node {
    border-radius: var(--run-tab-radius, 0);
  }

  .run-node.holds-shown {
    background: var(--run-node-shown-background, transparent);
    box-shadow: inset 0 0 0 var(--border-thin)
      var(--run-node-shown-border, transparent);
  }

  /* Under the titles, past the status column. */
  .show-more {
    margin-inline-start: var(--run-tab-status-width);
  }

  .child-runs {
    padding-inline-start: var(--run-tab-child-indent, var(--wa-space-xs));
    margin-inline-start: var(--run-tab-child-margin, var(--wa-space-2xs));
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }
`;
