/** Component-scoped styles for {@link ProviderKeyList}. */

import { css, type CSSResult } from 'lit';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

export const providerKeyListStyles: CSSResult = css`
  .provider-name {
    font-weight: var(--font-weight-medium);
    white-space: nowrap;
  }

  .coding-plan .provider-name {
    flex: 1;
  }
  .coding-plan {
    padding-block: var(--wa-space-xs);
    border-block-start: var(--border-thin) solid var(--color-border);
  }
  .provider-actions {
    white-space: nowrap;
  }

  .provider-row-hint {
    margin: 0;
    padding: 0 var(--wa-space-s) var(--wa-space-xs) var(--wa-space-l);
    ${detailTextDeclarations}
    line-height: var(--line-height-normal);
  }

  wa-button.provider-setting-link {
    margin-inline-start: var(--wa-space-2xs);
  }
`;
