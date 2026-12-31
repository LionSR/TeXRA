import { joinFacts } from '@texra-ai/worldline/schemas';
import { html, type TemplateResult } from 'lit';

import type { ContextManagementRow } from '@texra-ai/worldline/transcript';

import { buildDetailsCard, buildDetailsSummary } from '../htmlBuilders';

/** A note on the context window: its label on the line, its numbers under it. */
export function formatContextManagementTemplate(
  row: ContextManagementRow,
): TemplateResult {
  const facts = joinFacts(
    row.items.map((item) => `${item.label}: ${item.value}`),
  );
  return buildDetailsCard({
    summary: buildDetailsSummary({
      iconName: 'arrow-down',
      label: row.label,
      labelClass: 'tool-use-title',
    }),
    body: () =>
      html`<div class="banner-content log-entry-content">${facts}</div>`,
    classes: { 'activity-row': true },
  });
}
