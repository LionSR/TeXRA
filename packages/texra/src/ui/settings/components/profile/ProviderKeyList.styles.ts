/** Component-scoped styles for {@link ProviderKeyList}. */

import { css, type CSSResult } from 'lit';

export const providerKeyListStyles: CSSResult = css`
  .provider-name {
    font-weight: var(--font-weight-medium);
    white-space: nowrap;
  }

  .coding-plan .provider-name {
    flex: 1;
  }
  .coding-plan {
    padding-block: var(--wa-space-s);
    border-block-start: var(--border-thin) solid var(--color-border);
  }
  .provider-actions {
    white-space: nowrap;
  }

  .provider-setting-warning {
    display: block;
  }

  .provider-row-hint {
    margin: 0;
    padding: 0 var(--wa-space-s) var(--wa-space-xs) var(--wa-space-l);
    font-size: var(--font-size-sm);
    line-height: var(--line-height-normal);
    color: var(--color-text-secondary);
  }

  wa-button.provider-setting-link {
    margin-inline-start: var(--wa-space-2xs);
  }
`;
