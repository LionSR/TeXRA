import { css, type CSSResult } from 'lit';
import { noticeStyles } from './surfaceStyles';
import { placeholderStyles } from '@ui/wa/emptyState';

import {
  buttonStyles,
  focusRingStyles,
  formControlStyles,
  iconSurfaceStyles,
  buttonResetDeclarations,
  settingsRowStyles,
  truncateDeclarations,
  visuallyHiddenDeclarations,
} from './controlStyles';

/**
 * Available to the accessibility tree, absent from the layout. Exported on
 * its own (and interpolated into `commonViewStyles` below) for roots that
 * compose a narrower sheet and so do not take the full common one.
 * `.has-hidden-label` does the same for a Web Awesome control's `label`, so
 * the label still names the control's inner input.
 */
export const visuallyHiddenStyles: CSSResult = css`
  .visually-hidden,
  .has-hidden-label::part(form-control-label) {
    ${visuallyHiddenDeclarations}
  }
`;

/**
 * The small-caps label over a group of rows (a run-list section, a menu
 * group, a palette group): one type treatment wherever a list is grouped.
 * Interpolate it into the rule that places the label; the desktop's light
 * DOM uses {@link overlineStyles}.
 */
export const overlineDeclarations: CSSResult = css`
  font-size: var(--font-size-caption);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--letter-spacing-caps);
  text-transform: uppercase;
  color: var(--color-text-secondary);
`;

/**
 * The muted caption under or beside a primary line: a hint, a count, a reset
 * time, a secondary detail. One type treatment wherever small secondary text
 * sits; interpolate it into the rule that places the text.
 */
export const captionDeclarations: CSSResult = css`
  font-size: var(--font-size-caption);
  color: var(--color-text-secondary);
`;

/**
 * Secondary text one step above a caption: a row's help, a card's
 * description, a request's detail line. Interpolate it into the rule that
 * places the text.
 */
export const detailTextDeclarations: CSSResult = css`
  font-size: var(--font-size);
  color: var(--color-text-secondary);
`;

/**
 * A column that takes the room its flex parent has left and clips at its own
 * edge, so that a child inside it scrolls and the page does not. Each level
 * between the view's root and its scroller needs it: one level without
 * `min-height: 0` lets the content push the whole chain taller.
 */
export const fillColumnDeclarations: CSSResult = css`
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
`;

/**
 * A page's one title: the welcome page, a new task, a Settings page, the
 * desktop's empty workspace. Interpolate it into the rule that places the
 * heading; the desktop's light DOM uses {@link pageTitleStyles}.
 */
export const pageTitleDeclarations: CSSResult = css`
  font-size: var(--font-size-title);
  font-weight: var(--font-weight-semibold);
  letter-spacing: var(--letter-spacing-tight);
  line-height: var(--line-height-heading);
  text-wrap: balance;
`;

/** {@link pageTitleDeclarations} as a class, for the desktop's light DOM. */
export const pageTitleStyles: CSSResult = css`
  .page-title {
    ${pageTitleDeclarations}
  }
`;

/** {@link overlineDeclarations} as a class, for a tree that adopts sheets
 *  rather than composing rules (the desktop's light DOM). */
export const overlineStyles: CSSResult = css`
  .overline {
    ${overlineDeclarations}
  }
`;

/** {@link truncateDeclarations} as a class, for the desktop's light DOM. */
export const truncateStyles: CSSResult = css`
  .truncate {
    ${truncateDeclarations}
  }
`;

/**
 * Busy state for an icon action button: a spinner overlays the button while
 * it works, instead of taking its own slot. The button stays in the flow
 * (so the toolbar never shifts when the busy flag toggles) and its glyph is
 * hidden under the spinner. Emitted by `renderIconActionButton({ busy })` —
 * the helper owns the markup, this sheet styles the class hooks.
 *
 * Interpolated into `commonViewStyles` below so the selectors have a single
 * source of truth.
 */
const busyIconButtonStyles: CSSResult = css`
  .action-icon-busy {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .action-icon-busy wa-button.is-busy {
    visibility: hidden;
  }

  .action-icon-busy .action-busy-spinner {
    position: absolute;
    inset: 0;
    margin: auto;
    font-size: var(--font-size-heading);
    pointer-events: none;
  }
`;

/**
 * The one drag-over skin for a file drop target driven by `FileDropController`:
 * the target takes `.is-drag-active` while files are over it, and may render
 * a `.drop-cue` naming what the drop does. The target needs
 * `position: relative` when it renders the cue.
 */
export const dropTargetStyles: CSSResult = css`
  .is-drag-active {
    outline: var(--border-medium) dashed var(--wa-color-brand-fill-loud);
    outline-offset: calc(-1 * var(--border-medium));
    background: color-mix(
      in srgb,
      var(--wa-color-brand-fill-quiet) 22%,
      transparent
    );
  }

  .drop-cue {
    position: absolute;
    inset: var(--wa-space-3xs);
    z-index: var(--layer-pinned);
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--border-radius);
    background: color-mix(
      in srgb,
      var(--wa-color-surface-default) 78%,
      transparent
    );
    color: var(--wa-color-text-normal);
    font-size: var(--font-size);
    font-weight: var(--font-weight-semibold);
    pointer-events: none;
  }
`;

/** The boxed `wa-details` skin, on its own for a root that composes a
 *  narrower sheet than `commonViewStyles`. */
export const panelCollapsibleStyles: CSSResult = css`
  /* The primitive owns one frame. Host borders would sit outside WA's own
     rounded base and create stray rules above and below the same panel. */
  .panel-collapsible::part(base) {
    border: var(--border-thin) solid var(--color-border);
    border-radius: var(--panel-radius);
    background: var(--wa-color-surface-default);
  }

  .panel-collapsible::part(header) {
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    background-color: var(--wa-color-surface-lowered);
    color: var(--wa-color-text-normal);
  }

  /* wa-details exposes the body via the 'content' part. The grid 1fr/0fr
     trick lets long content scale without a fixed max-height cap. The
     direct child wrapper carries 'overflow: hidden' and 'min-height: 0'
     so the grid row can clamp it without truncation jumps. */
  .panel-collapsible::part(content) {
    padding: 0 var(--wa-space-2xs) var(--wa-space-2xs);
    display: grid;
    grid-template-rows: 1fr;
  }

  .panel-collapsible:not([open])::part(content) {
    grid-template-rows: 0fr;
  }

  .panel-collapsible::part(content) > * {
    overflow: hidden;
    min-height: 0;
  }
`;

export const commonViewStyles: CSSResult = css`
  ${noticeStyles}

  /* captionDeclarations as a class, for an element whose own rules place it
     and leave its type alone. */
  .caption {
    ${captionDeclarations}
  }

  .settings-disclosure-list {
    display: grid;
    gap: 0;
    border-block: var(--border-thin) solid var(--color-border);
  }

  /* Single-open disclosure pattern: consumers (ModelSelectionList,
     ProviderKeyList) keep exactly one item expanded at a time, closing the
     previous one when a new summary opens. The toggling lives in each
     component (it's a few lines of state, not worth a shared mixin), but new
     surfaces should copy the same one-open invariant rather than allowing
     independent <details>-style toggles. */
  .settings-disclosure {
    overflow: hidden;
    border-block-end: var(--border-thin) solid var(--color-border);
    background: var(--wa-color-surface-default);
  }

  .settings-disclosure:last-child {
    border-block-end: 0;
  }

  .settings-disclosure-summary {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    min-height: var(--height-control);
    color: var(--wa-color-text-normal);
    transition: background-color var(--transition-fast);
  }

  .settings-disclosure-summary:hover {
    background: var(--surface-hover);
  }

  .settings-disclosure-toggle {
    display: block;
    min-width: 0;
  }

  .settings-disclosure-toggle::part(base) {
    justify-content: flex-start;
    width: 100%;
    min-height: var(--height-control);
    height: auto;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    border: 0;
    border-radius: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
  }

  .settings-disclosure-toggle::part(label) {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    width: 100%;
    min-width: 0;
  }

  .settings-disclosure-toggle:hover::part(base) {
    background: transparent;
  }

  .settings-disclosure-status,
  .settings-disclosure-actions {
    padding-inline-end: var(--wa-space-xs);
    white-space: nowrap;
  }

  .settings-disclosure-actions {
    display: flex;
    align-items: center;
  }

  .settings-disclosure-content {
    padding: var(--wa-space-xs);
    border-top: var(--border-thin) solid var(--color-border);
    background: var(--wa-color-surface-lowered);
  }

  ${panelCollapsibleStyles}

  /* Quiet collapsible - a borderless, low-emphasis disclosure for inline
     toggles (e.g. "Show full instructions" or a memory "Contents" preview).
     One shared look so the same control reads identically wherever it appears,
     instead of each call site rolling its own header padding/size/color. */
  .collapsible-quiet::part(base) {
    background: transparent;
    border: none;
    border-radius: 0;
  }

  .collapsible-quiet::part(header) {
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    min-height: 20px;
    ${detailTextDeclarations}
    font-weight: var(--font-weight-normal);
  }

  .collapsible-quiet[open]::part(header) {
    color: var(--wa-color-text-normal);
  }

  /* Same grid 1fr/0fr collapse as .panel-collapsible so the quiet variant is
     self-contained. */
  .collapsible-quiet::part(content) {
    display: grid;
    grid-template-rows: 1fr;
    padding: var(--wa-space-2xs) 0 0;
  }

  .collapsible-quiet:not([open])::part(content) {
    grid-template-rows: 0fr;
  }

  .collapsible-quiet::part(content) > * {
    overflow: hidden;
    min-height: 0;
  }

  .action-button-group {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    flex-wrap: nowrap;
  }

  ${buttonStyles}
  ${iconSurfaceStyles}
  ${busyIconButtonStyles}
  ${formControlStyles}
  ${focusRingStyles}

  ${visuallyHiddenStyles}
  ${settingsRowStyles}
  ${placeholderStyles}

  wa-checkbox,
  wa-radio,
  wa-switch {
    font-size: var(--font-size);
  }

  wa-checkbox::part(label),
  wa-radio::part(label),
  wa-switch::part(label) {
    font-size: var(--font-size);
    padding-inline-start: 0;
    line-height: var(--line-height-normal);
  }

  wa-checkbox::part(base),
  wa-radio::part(base),
  wa-switch::part(base) {
    align-items: center;
    gap: var(--wa-space-xs);
  }

  /* Web Awesome paints the checked switch thumb with surface-default (dark in
     dark mode) and the unchecked thumb with the quiet control border. Pinning
     the unchecked thumb to secondary ink and the checked thumb to brand-on-loud
     keeps both states legible across light and dark themes. */
  wa-switch::part(thumb) {
    background-color: var(--color-text-secondary);
  }

  wa-switch:is([checked], :state(checked))::part(thumb) {
    background-color: var(--wa-color-brand-on-loud);
  }

  /* A choice between two to four: one quiet track as tall as a control, the
     chosen part a selected fill inset in it. */
  wa-radio-group:has(
      > wa-radio[appearance='button']
    )::part(form-control-input) {
    box-sizing: border-box;
    gap: var(--wa-space-3xs);
    width: fit-content;
    min-height: var(--height-control);
    padding: var(--wa-space-3xs);
    border: var(--border-thin) solid var(--control-outline);
    border-radius: var(--control-radius);
    background: var(--control-fill);
  }

  wa-radio[appearance='button'] {
    min-height: 0;
    margin: 0;
    padding-inline: calc(var(--control-padding-inline) * 1.5);
    border-color: transparent;
    border-radius: var(--border-radius);
    background: transparent;
  }

  wa-radio[appearance='button']:hover {
    background: var(--surface-hover);
  }

  wa-radio[appearance='button']:state(checked) {
    border-color: var(--control-outline);
    background: var(--surface-selected);
    font-weight: var(--font-weight-medium);
  }

  wa-radio:not([appearance='button']) {
    --checked-icon-color: var(--wa-color-focus);
  }

  @media (forced-colors: active) {
    wa-switch::part(thumb),
    wa-switch:is([checked], :state(checked))::part(thumb) {
      background-color: ButtonText;
    }
  }

  .clickable-link {
    cursor: pointer;
    /* No fill or border to round — this is here so the shared focus ring,
       which follows the element's own radius, doesn't draw a hard rectangle
       around a text link. */
    border-radius: var(--border-radius);
    color: var(--color-text-link);
    /* Inline-in-prose link: underline at rest, since hue alone is not a
       reliable 3:1 cue against surrounding text across host themes. */
    text-decoration: underline;
    transition: color var(--transition-fast);
  }

  .clickable-link:hover {
    color: var(--color-text-link-active);
  }

  /* A link that runs an action is a native button inside the sentence (a
     wa-button is inline-flex and would break the line); drop its box. */
  button.clickable-link {
    padding: 0;
    ${buttonResetDeclarations}
  }

  .detail-list {
    list-style: none;
    margin: 0;
  }

  .detail-item {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
  }

  .details-summary {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    padding: var(--wa-space-3xs) 0;
    border-radius: var(--border-radius);
    cursor: pointer;
    list-style: none;
    user-select: none;
  }

  /* Compact banner variant used by progress-view custom-element panels. */
  wa-details.banner-details::part(base) {
    border: 0;
    border-radius: 0;
    background: transparent;
  }

  wa-details.banner-details::part(header),
  wa-details.banner-details::part(content) {
    padding: 0;
  }

  [hidden] {
    display: none !important;
  }

  /* Shared tab content container — consistent max-width and centering for all settings tabs */
  .tab-content-container {
    box-sizing: border-box;
    width: 100%;
    max-width: 1000px;
    margin: 0 auto;
  }

  .tab-content-container > section + section {
    margin-block-start: var(--wa-space-m);
  }

  .settings-section-heading {
    display: grid;
    gap: var(--wa-space-3xs);
    margin: 0 0 var(--wa-space-2xs);
  }

  /* Headings with no rows between them are sections of prose. */
  .settings-section-heading + .settings-section-heading {
    margin-block-start: var(--wa-space-m);
  }

  .settings-section-heading-row {
    display: flex;
    align-items: center;
    gap: var(--wa-space-xs);
    min-width: 0;
  }

  .settings-section-heading-title {
    margin: 0;
    color: var(--wa-color-text-normal);
    font-size: var(--font-size);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-heading);
  }

  .settings-section-heading-description {
    max-width: 72ch;
    margin: 0;
    ${detailTextDeclarations}
    line-height: var(--line-height-normal);
  }

  .settings-section-heading-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-xs);
    margin-inline-start: auto;
  }

  @container settings (max-width: 520px) {
    .settings-section-heading-row {
      flex-wrap: wrap;
    }

    .settings-section-heading-actions {
      width: 100%;
      margin-inline-start: 0;
    }

    .settings-row-control {
      justify-content: flex-start;
    }
  }
`;
