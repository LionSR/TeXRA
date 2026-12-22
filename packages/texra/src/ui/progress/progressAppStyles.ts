// Third-party imports
import { css } from 'lit';

// Shared styles
import { visuallyHiddenStyles } from '@ui/styles';
import { buttonStyles, formControlStyles } from '@ui/styles/controlStyles';
import {
  overlineDeclarations,
  panelCollapsibleStyles,
} from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import { noticeStyles, readingColumnStyles } from '@ui/styles/surfaceStyles';

import { placeholderStyles } from '@ui/wa/emptyState';

import { heroStyles } from './components/NewTaskHero';

/**
 * Layout for the `<progress-app>` shell: the 38px header, the body, the
 * docked task list of the wide editor tab, and the empty state.
 */
export const progressAppStyles = css`
  ${noticeStyles}
  ${panelCollapsibleStyles}

  .request-notice {
    ${readingColumnStyles}
    margin-block: var(--message-gap);
  }

  .request-notice-content {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: var(--wa-space-s);
    overflow-wrap: anywhere;
  }

  :host {
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
    container-type: inline-size;
    /* The docked task list's width: the dock (session-drawer) and the
       header column above it read it, so the two stay aligned. */
    --task-dock-width: 300px;
  }

  /* The skins of what the shell draws through the kit: its buttons, the
     task filter and the task menu's items, and the empty line. */
  ${buttonStyles}
  ${formControlStyles}
  ${placeholderStyles}

  ${visuallyHiddenStyles}

  .shell {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
    flex-direction: column;
    overflow: hidden;
    background: var(--wa-color-surface-default);
    color: var(--wa-color-text-normal);
  }

  .shell-header {
    display: flex;
    flex: 0 0 auto;
    min-height: var(--height-header);
    border-bottom: var(--border-thin) solid var(--color-border);
  }

  /* Workspace controls live in the host's own title bar. This header
     belongs to the task and aligns with the host's file-tab strip. */
  :host([placement='embedded']) .shell-header {
    border-bottom: 0;
  }
  /* The embedded new task is one centred group: hero, attachments and
     composer together, not the hero at the top and the composer across an
     empty page at the bottom. */
  :host([placement='embedded']) .empty {
    /* \`safe\`: a group taller than the pane starts at the top, not clipped. */
    justify-content: safe center;
    --hero-align: start;
    --hero-text-align: start;
    --hero-padding-inline: 0;
    /* One readable column, as the wide editor tab has: the host's window is
       wide and a launcher stretched edge to edge reads as packed. The pane
       still scrolls at its own edge. */
    --column-inset: calc((100% - var(--conversation-width)) / 2);
    box-sizing: border-box;
    padding: var(--wa-space-l)
      max(var(--wa-space-l), var(--column-inset) + var(--wa-space-l))
      var(--wa-space-4xl);
    scrollbar-width: thin;
  }
  /* With past tasks under the composer the page reads from the top, so the
     composer keeps its place from one project to the next. */
  :host([placement='embedded']) .empty:has(project-overview) {
    justify-content: start;
    padding-top: 8vh;
  }
  project-overview {
    padding-block: var(--wa-space-xl);
  }
  :host([placement='embedded']) .hero-wrap {
    padding-block: 0 var(--wa-space-m);
  }
  :host([placement='embedded']) .header-main {
    padding-inline: var(--wa-space-l);
  }
  :host([placement='embedded']) .launch-banners {
    margin-top: 0;
  }

  .header-dock {
    display: none;
    align-items: center;
    gap: var(--wa-space-3xs);
    min-width: 0;
    height: 100%;
    padding: 0 var(--wa-space-2xs) 0 var(--wa-space-xs);
    border-inline-end: var(--border-thin) solid var(--color-border);
    background: var(--wa-color-surface-lowered);
  }

  .header-main {
    display: flex;
    flex: 1 1 auto;
    align-items: center;
    gap: var(--wa-space-3xs);
    min-width: 0;
    padding: 0 var(--wa-space-xs);
  }

  .shell-title {
    min-width: 0;
    padding-inline-start: var(--wa-space-3xs);
    ${truncateDeclarations}
    font-weight: var(--font-weight-semibold);
  }

  .spacer {
    flex: 1 1 auto;
  }

  .header-run {
    flex: 1 1 auto;
  }

  .activity {
    display: flex;
    flex: 0 0 clamp(300px, 31%, 380px);
    min-width: 0;
    border-inline-start: var(--border-thin) solid var(--color-border);
    background: var(--wa-color-surface-default);
  }

  @container (max-width: 740px) {
    .activity {
      position: absolute;
      inset-block: 0;
      inset-inline-end: 0;
      width: min(340px, 100%);
      box-sizing: border-box;
      z-index: var(--layer-pinned);
      box-shadow: var(--floating-shadow);
    }
  }

  .shell-body {
    position: relative;
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
  }

  .reading {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    min-width: 0;
  }

  .task-filter {
    flex: 0 0 auto;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    border-bottom: var(--border-thin) solid var(--color-border);
  }

  /* A task off screen waits for the person: its list's button is dotted. */
  .sessions-button.has-request {
    position: relative;
  }
  .sessions-button.has-request::after {
    content: '';
    position: absolute;
    inset-block-start: var(--wa-space-3xs);
    inset-inline-end: var(--wa-space-3xs);
    width: var(--status-dot-size);
    height: var(--status-dot-size);
    border-radius: 50%;
    background: var(--color-warning);
    pointer-events: none;
  }

  .shell.is-docked .shell-header {
    display: grid;
    grid-template-columns: var(--task-dock-width) minmax(0, 1fr);
  }
  .shell.is-docked .header-dock {
    display: flex;
  }
  /* The dock names the project and replaces the Tasks button. */
  .shell.is-docked .sessions-button,
  .shell.is-docked .header-main-title {
    display: none;
  }
  .shell.is-docked .reading {
    align-items: stretch;
  }
  .shell.is-docked .reading > .empty {
    width: min(var(--conversation-width), 100%);
    margin: 0 auto;
  }

  /* Empty state: hero, context disclosure, Active now, the expanded composer. */
  .empty {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  /* Hero, context, and Active now stack at the top; the free space sits
     below them and the composer alone is at the bottom. */
  .hero-wrap {
    display: flex;
    flex-direction: column;
    flex: 0 0 auto;
    gap: var(--wa-space-s);
    padding: var(--wa-space-m) var(--wa-space-xs);
  }

  ${heroStyles}

  .context-summary {
    display: inline-flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    min-width: 0;
    font-size: var(--font-size);
  }

  .context-files {
    min-width: 0;
    ${truncateDeclarations}
    color: var(--color-text-secondary);
  }

  .context-body {
    display: flex;
    flex-direction: column;
    gap: var(--wa-space-xs);
  }

  .active-now {
    flex: 0 1 auto;
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 0 var(--wa-space-xs) var(--wa-space-3xs);
  }

  .active-label {
    padding: 0 0 var(--wa-space-3xs);
    ${overlineDeclarations}
  }

  .active-now run-tabs {
    flex: 0 1 auto;
    min-height: 0;
  }

  /* The five banners sit directly above the composer; the free
     space is above them. */
  .launch-banners {
    flex: 0 0 auto;
    margin-top: auto;
    padding: 0 var(--wa-space-xs);
  }

  .launch-composer {
    flex: 0 0 auto;
    padding: var(--wa-space-3xs) var(--wa-space-xs) var(--wa-space-xs);
  }

  wa-icon {
    font-size: 1em;
  }
`;
