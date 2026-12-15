/** One reading column for the transcript, approvals and composer. */

// Third-party imports
import { css, type CSSResult } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { fillColumnDeclarations } from '@ui/styles/commonViewStyles';
import { readingColumnStyles } from '@ui/styles/surfaceStyles';

export const conversationContentStyles: CSSResult = css`
  :host {
    /* One reading measure across the request dock, transcript and footer.
       The log scroller stays full-width; its contents use the same gutter. */
    --conversation-width: 760px;
    --conversation-gutter: var(--wa-space-m);
    container-type: inline-size;
    ${fillColumnDeclarations}
    flex-basis: 0%;
    background: var(--wa-color-surface-default);
    color: var(--wa-color-text-normal);
  }

  @container (max-width: 520px) {
    :host {
      --conversation-gutter: var(--wa-space-s);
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
     and are not height-capped with the plan. A shared prelude max-height used to clip the Approve
     row when command details filled the pane (sticky actions alone could
     not recover once the whole card sat below the fold). */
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
    min-height: var(--height-button);
    padding: var(--wa-space-s) 0 0;
    border-top: var(--border-thin) solid var(--color-border);
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
  }

  /* A fork's first line, where its own transcript begins. */
  .forked-from-line {
    display: flex;
    align-items: baseline;
    gap: var(--wa-space-2xs);
    margin: var(--wa-space-xs) 0;
    color: var(--color-text-secondary);
    font-size: var(--font-size-sm);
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
