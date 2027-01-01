/** One reading column for the transcript, approvals and composer. */

// Third-party imports
import { css, type CSSResult } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import {
  fillColumnDeclarations,
  detailTextDeclarations,
} from '@ui/styles/commonViewStyles';
import { readingColumnStyles } from '@ui/styles/surfaceStyles';

export const conversationContentStyles: CSSResult = css`
  /* The log scroller stays full-width; its contents use the conversation's
     gutter (--conversation-gutter). */
  :host {
    container-type: inline-size;
    ${fillColumnDeclarations}
    flex-basis: 0%;
    background: var(--wa-color-surface-default);
    color: var(--wa-color-text-normal);
  }

  @container (max-width: 520px) {
    :host {
      --wa-conversation-gutter: var(--wa-space-s);
    }
  }

  .process-command {
    padding-top: var(--wa-space-xs);
  }

  /* The command as the session's first line: "$ <command>" on the
     same surface and in the same type as the output under it, with no
     frame of its own. */
  .command-strip {
    display: flex;
    align-items: baseline;
    gap: var(--wa-space-xs);
    padding: 0 0 var(--wa-space-2xs);
    margin: 0;
    color: var(--wa-color-terminal-foreground);
    font-family: var(--wa-font-family-mono);
    font-size: var(--wa-editor-font-size);
    max-height: min(32vh, 320px);
    overflow-y: auto;
    overflow-x: hidden;
    ${preservedTextDeclarations}
  }

  .command-strip > * {
    min-width: 0;
  }

  .prompt {
    color: var(--wa-color-terminal-ansi-green);
    font-weight: var(--font-weight-semibold);
    user-select: none;
    flex: 0 0 auto;
  }

  .command {
    flex: 1 1 auto;
  }

  .conversation-content {
    ${fillColumnDeclarations}
  }

  .conversation-column {
    ${readingColumnStyles}
  }

  /* Pending approvals sit where the conversation ends, above the composer,
     with a height cap of their own, so the prelude never pushes the Approve
     row out of the pane. */
  .conversation-approval-dock {
    flex: 0 1 auto;
    min-height: 0;
    max-height: min(52%, 30rem);
    padding-block: var(--wa-space-2xs) 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior-block: contain;
    scrollbar-width: thin;
    position: relative;
    z-index: var(--layer-pinned);
    background: var(--wa-color-surface-default);
  }

  .conversation-prelude,
  .conversation-epilogue {
    flex: 0 1 auto;
    min-height: 0;
    /* The children own their spacing. Empty custom elements still count as
       children, so :empty cannot remove padding from an unused prelude. */
    padding-top: 0;
    overflow-x: hidden;
    overflow-y: auto;
    overscroll-behavior-block: contain;
    scrollbar-width: thin;
  }

  .conversation-prelude:empty,
  .conversation-epilogue:empty {
    display: none;
  }

  .conversation-prelude {
    max-height: min(38%, 22rem);
  }

  .conversation-epilogue {
    max-height: min(42%, 25rem);
  }

  .conversation-next {
    flex: 0 0 auto;
  }

  .conversation-log {
    display: flex;
    flex: 1 1 12rem;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .conversation-log stage-list {
    display: flex;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 0;
  }

  /* The page has the whole pane but for the line under it. */
  .conversation-page {
    flex: 1 1 0;
  }

  .conversation-page:not([fills]) {
    display: none;
  }

  .conversation-composer-dock.is-under-page {
    --conversation-width: 100%;
    --conversation-gutter: var(--wa-space-m);
    padding-block: 0;
    border-top: var(--border-thin) solid var(--color-border);
  }

  .conversation-composer-dock {
    position: relative;
    /* Pinned like the approval dock, and above it. */
    z-index: calc(var(--layer-pinned) + 1);
    flex: 0 0 auto;
    padding: var(--wa-space-xs) 0 var(--wa-space-m);
    background: var(--wa-color-surface-default);
  }

  .conversation-composer-dock session-banners {
    display: block;
    padding: 0 var(--wa-space-3xs);
  }

  .conversation-ended {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-s);
    min-height: var(--height-control);
    padding: var(--wa-space-s) 0 0;
    border-top: var(--border-thin) solid var(--color-border);
    ${detailTextDeclarations}
  }

  /* A fork's first line, where its own transcript begins. */
  .forked-from-line {
    display: flex;
    align-items: baseline;
    gap: var(--wa-space-2xs);
    margin: var(--wa-space-xs) 0;
    ${detailTextDeclarations}
  }

  .conversation-ended > span {
    flex: 1 1 auto;
  }

  @container (max-width: 640px) {
    .conversation-approval-dock {
      max-height: min(48%, 24rem);
    }

    .conversation-prelude {
      max-height: min(34%, 17rem);
    }

    .conversation-epilogue {
      max-height: min(36%, 18rem);
    }

    .conversation-composer-dock {
      padding-bottom: var(--wa-space-xs);
    }
  }
`;
