// Inline loading-state pattern shared between hosts. Counterpart to
// renderEmptyState, styled by the same sheet (placeholderStyles).

import '@awesome.me/webawesome/dist/components/skeleton/skeleton.js';
import { html, type TemplateResult } from 'lit';

const line = html`<wa-skeleton effect="sheen"></wa-skeleton>`;

/** Three placeholder lines where content is about to appear; `label` names what is loading. */
export function renderLoadingState(label: string): TemplateResult {
  // Stable role="status" region: the label announces when the loading state
  // appears, and aria-busy marks the region while content is being loaded.
  return html`
    <div
      class="loading-state"
      role="status"
      aria-busy="true"
      aria-label=${label}
    >
      ${line}${line}${line}
    </div>
  `;
}
