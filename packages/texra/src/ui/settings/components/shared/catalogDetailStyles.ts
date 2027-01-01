import { css, type CSSResult } from 'lit';

export const catalogDetailStyles: CSSResult = css`
  .catalog-detail-name {
    overflow-wrap: anywhere;
    margin: 0 0 var(--wa-space-2xs);
    font-size: var(--font-size-heading);
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-heading);
  }
  .catalog-detail-description {
    line-height: var(--line-height-normal);
    margin: 0 0 var(--wa-space-xs);
    overflow-wrap: anywhere;
  }
`;
