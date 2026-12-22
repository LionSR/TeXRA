import { css, type CSSResult } from 'lit';

import { toneStyles } from './toneStyles';

/** The status dot (a run's state in its header, the unseen mark on its
 *  row), filled with its tone's colour alone: an `opacity` over a
 *  translucent token falls under the 3:1 non-text contrast minimum. */
export const statusIndicatorStyles: CSSResult = css`
  ${toneStyles}

  .status-indicator {
    width: var(--status-dot-size);
    height: var(--status-dot-size);
    border-radius: 50%;
    display: inline-block;
    flex-shrink: 0;
    background-color: var(--tone-color, var(--color-text-secondary));
  }
`;
