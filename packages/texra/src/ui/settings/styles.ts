// Third-party imports
import { css, type CSSResult } from 'lit';

// Local imports
import {
  overlineDeclarations,
  pageTitleDeclarations,
  detailTextDeclarations,
} from '@ui/styles/commonViewStyles';
import { iconBoxDeclarations } from '@ui/styles/controlStyles';

export const settingsViewStyles: CSSResult[] = [
  css`
    :host {
      display: block;
      min-width: 0;
      height: 100%;
      overflow: hidden;
    }

    .settings-container {
      container: settings / inline-size;
      display: flex;
      flex-direction: column;
      min-width: 0;
      height: 100%;
      overflow: hidden;
    }

    .settings-navigation {
      z-index: var(--layer-pinned);
      flex: 0 0 auto;
      border-bottom: var(--border-thin) solid var(--color-border);
      background: var(--settings-nav-surface);
      --settings-nav-surface: color-mix(
        in srgb,
        var(--wa-color-surface-lowered) 86%,
        var(--wa-color-surface-default)
      );
    }

    /* The pages scroll inside a wa-scroller, which fades the edge that hides
       more of them into the navigation's own surface. */
    .settings-navigation wa-scroller {
      --shadow-color: var(--settings-nav-surface);
    }

    .settings-page-nav {
      display: flex;
      align-items: center;
      width: max-content;
      gap: var(--wa-space-3xs);
      min-height: var(--height-control);
      padding: 0 var(--wa-space-xs);
    }

    /* Sections belong below the current page heading, beside their content. */
    .settings-section-nav {
      display: flex;
      flex-wrap: wrap;
      gap: var(--wa-space-2xs);
      margin-bottom: var(--wa-space-xs);
      padding-bottom: var(--wa-space-xs);
      border-bottom: var(--border-thin) solid var(--color-border);
    }

    /* The first label, not its fill, starts on the page's text edge. */
    .settings-section-button:first-child {
      margin-inline-start: calc(-1 * var(--wa-space-xs));
    }

    .settings-section-button::part(base) {
      min-height: var(--height-control);
      padding-inline: var(--wa-space-xs);
      ${detailTextDeclarations}
      border: 0;
      border-radius: var(--control-radius);
      background: transparent;
    }

    /* Neutral, like the page buttons one level up. */
    .settings-section-button[data-active='true']::part(base) {
      background: var(--surface-selected);
      color: var(--wa-color-text-normal);
      font-weight: var(--font-weight-medium);
    }

    .settings-page-button {
      flex: 0 0 auto;
      white-space: nowrap;
    }

    .settings-page-button::part(base) {
      justify-content: center;
      min-height: var(--height-control);
      padding: 0 var(--wa-space-xs);
      border: 0;
      border-radius: 0;
      background: transparent;
      ${detailTextDeclarations}
      font-weight: var(--font-weight-normal);
      box-shadow: inset 0 -2px transparent;
      transition:
        background-color var(--transition-fast),
        color var(--transition-fast),
        box-shadow var(--transition-fast);
    }

    .settings-page-button:hover::part(base) {
      background: var(--surface-hover);
      color: var(--wa-color-text-normal);
    }

    .settings-page-button[data-active='true']::part(base) {
      color: var(--wa-color-text-normal);
      font-weight: var(--font-weight-medium);
      box-shadow: inset 0 -2px var(--wa-color-text-normal);
    }

    .settings-page-button wa-icon,
    .settings-tab-icon {
      display: grid;
      ${iconBoxDeclarations}
      line-height: var(--line-height-tight);
    }

    .settings-panel {
      container: settings / inline-size;
      flex: 1;
      box-sizing: border-box;
      min-width: 0;
      min-height: 0;
      max-width: 100%;
      padding: var(--wa-space-m);
      overflow: auto;
      overscroll-behavior: contain;
    }

    .settings-page-header {
      margin-bottom: var(--wa-space-xs);
    }

    .memory-page {
      display: flex;
      flex-direction: column;
      gap: var(--wa-space-xs);
    }

    .memory-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--wa-space-xs);
    }

    .settings-page-header h1 {
      margin: 0;
      color: var(--wa-color-text-normal);
      ${pageTitleDeclarations}
    }

    /* Desktop settings have enough room for a persistent section rail.
       Keeping the categories in one column leaves a stable reading edge. */
    :host([data-desktop-view]) .settings-container {
      display: grid;
      grid-template-columns: clamp(136px, 20%, 196px) minmax(0, 1fr);
    }

    :host([data-desktop-view]) .settings-navigation {
      display: flex;
      flex-direction: column;
      min-height: 0;
      border-bottom: 0;
      border-inline-end: var(--border-thin) solid var(--color-border);
      --settings-nav-surface: var(--wa-color-surface-lowered);
    }

    :host([data-desktop-view]) .settings-page-nav {
      flex-direction: column;
      align-items: stretch;
      width: auto;
      padding: var(--wa-space-xs);
    }

    .settings-nav-group-label {
      margin-block-start: var(--wa-space-s);
      padding: var(--wa-space-2xs) var(--wa-space-xs);
      ${overlineDeclarations}
      line-height: var(--line-height-normal);
    }

    .settings-nav-group-label:first-child {
      margin-block-start: 0;
    }

    :host([data-desktop-view]) .settings-page-button::part(base) {
      justify-content: flex-start;
      gap: var(--wa-space-xs);
      padding-inline: var(--wa-space-xs);
      border-radius: var(--control-radius);
      box-shadow: none;
      white-space: normal;
      text-align: start;
    }

    :host([data-desktop-view]) .settings-page-button::part(start) {
      flex: none;
      margin: 0;
    }

    :host([data-desktop-view]) .settings-tab-icon {
      width: var(--font-size-icon);
      height: var(--font-size-icon);
    }

    :host([data-desktop-view])
      .settings-page-button[data-active='true']::part(base) {
      background: var(--surface-selected);
      font-weight: var(--font-weight-semibold);
    }

    @container settings (max-width: 520px) {
      .settings-page-nav {
        padding-inline: var(--wa-space-2xs);
      }

      /* Narrow panes keep the words and drop the icons: six short labels
         fit a sidebar, and the strip scrolls if they ever do not. */
      .settings-page-button::part(base) {
        padding: 0 var(--wa-space-2xs);
      }

      .settings-page-button::part(start) {
        display: none;
      }

      .settings-panel {
        padding: var(--wa-space-xs);
      }
    }
  `,
];
