// Third-party imports
import { css } from 'lit';

// Local imports - shared styles
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import {
  buttonResetDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { statusIndicatorStyles } from '@ui/styles/statusIndicatorStyles';

/** Styles for the individual <run-tab> row. */
export const runTabStyles = css`
  ${statusIndicatorStyles}

  :host {
    display: block;
    padding-block: var(--run-tab-row-gap, var(--wa-space-3xs));
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
  }

  .tab-container {
    display: var(--run-tab-layout, flex);
    /* The status, the title, a chevron where there is one, and the time,
       whose place the menu takes. */
    grid-template-columns:
      var(--run-tab-status-width) minmax(0, 1fr)
      auto minmax(var(--run-tab-time-width), auto);
    align-items: center;
    position: relative;
    width: 100%;
    min-width: 0;
    max-width: 100%;
    gap: var(--wa-space-2xs);
    min-height: var(--height-control);
    border-radius: var(--run-tab-radius, var(--border-radius));
    padding-inline-end: var(--wa-space-2xs);
    box-sizing: border-box;
    overflow: hidden;
  }

  .tab-select-tooltip-anchor {
    grid-column: 2;
    grid-row: 1;
    flex: 1;
    display: flex;
    min-width: 0;
  }

  .tab {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    min-height: var(--height-control);
    justify-content: center;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    padding-inline-start: var(
      --run-tab-padding-inline-start,
      var(--wa-space-xs)
    );
    ${buttonResetDeclarations}
    color: var(--wa-color-text-normal);
    text-align: start;
    font-family: var(--font-family);
    box-sizing: border-box;
    font-size: var(--font-size);
    line-height: var(--line-height-normal);
    min-width: 0;
    overflow-x: hidden;
  }

  /* In the grid the whole row selects its task; the chevron and the menu
     stand above that. */
  :host([projectrail]) .tab {
    padding-inline-end: 0;
  }
  :host([projectrail]) .tab::after {
    content: '';
    position: absolute;
    inset: 0;
  }
  .tab-expand,
  .tab-actions {
    position: relative;
    z-index: 1;
  }

  .tab-header {
    display: flex;
    align-items: center;
    gap: var(--wa-space-3xs);
    width: 100%;
    min-width: 0;
  }

  .tab-title {
    flex: 1;
    min-width: 0;
    ${truncateDeclarations}
  }

  /* Finished while the user was elsewhere: a quiet cue that clears once the
     run is on screen, the way an unread mark does. */
  .tab-unseen {
    background-color: var(--wa-color-brand-fill-loud);
  }

  .tab-container.is-unseen .tab-title {
    font-weight: var(--font-weight-semibold);
  }

  /* Canonical states use only the glyph, except a pending approval, which
     also says its word ("Waiting for input").
     Selection overrides both below so row hierarchy remains stronger than
     lifecycle. */
  .tab-status {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
    gap: var(--wa-space-2xs);
    max-width: var(--run-tab-status-width, 50%);
    overflow: hidden;
    color: var(--wa-color-text-normal);
    font-size: var(--font-size-caption);
    line-height: var(--line-height-tight);
    white-space: nowrap;
    justify-content: center;
    width: var(--run-tab-status-width, auto);
    grid-column: 1;
    grid-row: 1;
  }

  /* A run with nothing to say: no lane where the status trails the row, a
     quiet dot where it leads it (the rail sets both properties). */
  .tab-status:empty {
    display: var(--run-tab-idle-status-display, none);
  }

  .tab-status:empty::before {
    content: '';
    width: var(--status-dot-size);
    height: var(--status-dot-size);
    border-radius: 50%;
    background: var(--wa-form-control-border-color, var(--color-border));
  }

  .tab-status-icon {
    display: inline-flex;
    flex-shrink: 0;
    inline-size: 1em;
    min-inline-size: 1em;
    block-size: 1em;
    color: var(--tone-color, var(--color-text-secondary));
  }

  .tab-status-label {
    ${truncateDeclarations}
  }

  .tab-meta {
    display: none;
    align-items: center;
    gap: var(--wa-space-3xs);
    ${captionDeclarations}
    width: 100%;
    min-width: 0;
    overflow: hidden;
  }

  /* Reveal the metadata line on hover, focus, or selection. The agent name
     renders as inline text on this line, alongside the worktree chip,
     timestamp, and model, when the title is the AI session one-liner. */
  .tab-container:hover .tab-meta,
  .tab-container:focus-within .tab-meta,
  .tab-container.is-active .tab-meta {
    display: flex;
  }

  .tab-meta .run-kind {
    margin-inline-start: var(--wa-space-2xs);
  }

  .tab-container:hover {
    background-color: var(--surface-hover);
  }

  /* The selected row's background and foreground are one pair: VS Code's
     list selection colors, or, where a host names neither (the desktop), the
     quiet brand fill with the foreground authored for it. Mixing one pair's
     background with the other's foreground is what drew dark-on-black. */
  .tab-container.is-active {
    background-color: var(
      --wa-color-list-active-bg,
      color-mix(in srgb, var(--wa-color-brand-fill-quiet) 85%, transparent)
    );
    color: var(--wa-color-list-active-fg, var(--wa-color-brand-on-quiet));
  }

  /*
   * Single descendant rule covers .tab, .tab-title, .tab-meta,
   * .tab-expand, and any nested spans
   * (.last-active, .model) and codicon glyphs.
   */
  .tab-container.is-active :is(.tab, .tab-title, .tab-expand) {
    color: inherit;
  }

  /* Whose model the run calls, as that company's mark, in the caption's
     color so the title stays the row's one strong element. */
  .tab-maker {
    flex: none;
    width: 1em;
    ${captionDeclarations}
  }

  /* The desktop project list ends a row with its time, and with its menu
     instead once the row is pointed at or focused. The time keeps its
     width, so the title stays as it was. */
  .tab-container:has(.tab-actions):is(:hover, :focus-within) .tab-time {
    visibility: hidden;
  }
  @media (hover: none) {
    .tab-container:has(.tab-actions) .tab-time {
      visibility: hidden;
    }
  }
  .tab-time {
    grid-column: 4;
    grid-row: 1;
    text-align: end;
    white-space: nowrap;
    ${captionDeclarations}
    font-variant-numeric: tabular-nums;
  }

  /* A collapsed parent's descendants, in words: how many it hides and how
     many of them are running. */
  .tab-rollup {
    flex-shrink: 0;
    margin-inline-end: var(--wa-space-2xs);
    ${captionDeclarations}
    white-space: nowrap;
  }

  /* The session view's banner copy: the unreadable detail or the interrupted notice. */
  .tab-detail {
    width: 100%;
    min-width: 0;
    ${truncateDeclarations}
    font-size: var(--font-size-caption);
    color: var(--tone-color);
  }

  /* A row at rest is its title and status glyph; its status detail (the
     interrupted, held-elsewhere or unreadable notice) appears with the
     metadata line, on hover, focus, or selection. */
  .tab-container:not(:hover, :focus-within, .is-active) .tab-detail {
    display: none;
  }

  /* The menu button stays in the row, so keyboard and screen reader reach rename
     and delete; it is drawn once the row is pointed at or focused. */
  .tab-container:not(:hover, :focus-within) .tab-actions {
    /* Zero where the button is hidden, full where nothing can hover. */
    width: calc(var(--height-control-compact) * var(--opacity-hover-reveal));
    overflow: hidden;
    opacity: var(--opacity-hover-reveal);
  }

  .tab-actions {
    /* Last in the row wherever a list puts the status and the chevron. */
    grid-column: 4;
    grid-row: 1;
    justify-self: end;
    display: block;
    width: var(--height-control-compact);
    height: var(--height-control-compact);
    flex-shrink: 0;
    color: var(--color-text-secondary);
  }

  .tab[hidden] {
    display: none;
  }

  .tab-rename {
    width: 100%;
    min-width: 0;
    margin-inline: var(--wa-space-2xs);
    align-self: center;
  }

  .nested-run-icon {
    display: inline-block;
    ${captionDeclarations}
    flex-shrink: 0;
    margin-inline-end: var(--wa-space-3xs);
  }

  .tab-expand {
    grid-column: 3;
    grid-row: 1;
    display: flex;
    align-items: center;
    height: 100%;
  }

  .tab-expand .icon-glyph {
    font-size: var(--font-size-caption);
  }

  .worktree {
    display: inline-flex;
    align-items: center;
    gap: var(--wa-space-3xs);
    min-width: 0;
  }
  .worktree bdi {
    ${truncateDeclarations}
    max-width: 16ch;
  }

  /* A run's name is unbounded length (a model writes a child's), so it is cut
     rather than crowd out what shares its line. */
  .agent-name {
    flex-shrink: 1;
    min-width: 0;
    ${truncateDeclarations}
  }
  .tab-header .agent-name {
    flex-shrink: 0;
    max-width: 45%;
    margin-inline-end: var(--wa-space-2xs);
    ${captionDeclarations}
  }

  /* One fact a line. */
  .tab-details {
    white-space: pre-line;
  }

  @media (forced-colors: active) {
    /* System selection colors override authored status hues. The focused
       button keeps its native forced-color outline. */
    .tab-container.is-active {
      background-color: Highlight;
      color: HighlightText;
    }

    .tab-container.is-active * {
      color: HighlightText;
    }
  }
`;
