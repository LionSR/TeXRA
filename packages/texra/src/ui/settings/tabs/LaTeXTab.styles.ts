/** Component-scoped styles for {@link LaTeXTab}. */

import { css, type CSSResult } from 'lit';

import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

export const latexTabStyles: CSSResult = css`
  :host {
    display: block;
  }

  .dependency-card {
    padding-block: var(--wa-space-xs);
    border-bottom: var(--border-thin) solid var(--color-border);
  }

  .dependency-row {
    display: flex;
    align-items: flex-start;
    gap: var(--wa-space-xs);
  }

  .dependency-icon {
    flex-shrink: 0;
    font-size: var(--font-size-heading);
  }

  .dependency-info {
    flex: 1;
    min-width: 0;
  }

  .dependency-name {
    font-weight: var(--font-weight-medium);
    color: var(--wa-color-text-normal);
  }

  .dependency-description {
    ${detailTextDeclarations}
    margin-top: var(--wa-space-3xs);
  }

  .dependency-guide-details {
    margin-top: var(--wa-space-2xs);
  }

  .dependency-guide-details::part(header) {
    padding-inline: 0;
  }

  .dependency-guide {
    padding: var(--wa-space-xs);
    background: var(--wa-color-surface-lowered);
    border-radius: var(--border-radius);
    font-size: var(--font-size);
    color: var(--wa-color-text-normal);
    line-height: var(--line-height-normal);
    ${preservedTextDeclarations}
  }

  .dependency-path {
    margin-top: var(--wa-space-3xs);
    font-family: var(--wa-font-family-mono);
    ${detailTextDeclarations}
    overflow-wrap: anywhere;
  }

  .dependency-install-actions {
    display: flex;
    align-items: center;
    gap: var(--wa-space-2xs);
    margin-top: var(--wa-space-2xs);
  }

  .install-command-text {
    flex: 1;
    min-width: 0;
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    background: var(--wa-color-surface-lowered);
    border-radius: var(--border-radius);
    font-family: var(--wa-font-family-mono);
    font-size: var(--font-size);
    color: var(--wa-color-text-normal);
    direction: ltr;
    overflow-wrap: anywhere;
    unicode-bidi: isolate;
  }

  /* The shared settings banner owns the callout; this view only lets the
     install command consume the remaining action-row width. */
  .prerequisite-hint {
    margin-bottom: var(--wa-space-xs);
  }

  .prerequisite-hint .settings-banner-actions {
    flex-wrap: nowrap;
  }

  .setting-config {
    font-family: var(--wa-font-family-mono);
    ${detailTextDeclarations}
    overflow-wrap: anywhere;
  }
`;
