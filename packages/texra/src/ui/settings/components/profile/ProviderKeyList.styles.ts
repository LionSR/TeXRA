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
  }
  .coding-plan + .coding-plan {
    border-block-start: var(--border-thin) solid var(--color-border);
  }
  /* A plan's settings always show, so they are rows of the plan and not
     the inside of an opened disclosure. */
  .coding-plan .settings-disclosure-summary:hover {
    background: transparent;
  }
  .coding-plan .settings-disclosure-content {
    padding: var(--wa-space-2xs) 0 0;
    border: 0;
    background: transparent;
  }
  .provider-actions {
    white-space: nowrap;
  }

  .provider-row-hint {
    margin: 0;
    /* The provider's name starts here: past the row's inset, its chevron
       and its logo. */
    padding: 0 var(--wa-space-s) var(--wa-space-xs)
      calc(var(--wa-space-xs) + 2 * (1.25em + var(--wa-space-2xs)));
    ${detailTextDeclarations}
    line-height: var(--line-height-normal);
  }

  wa-button.provider-setting-link {
    margin-inline-start: var(--wa-space-2xs);
  }
`;
