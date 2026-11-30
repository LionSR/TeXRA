import '@ui/progress/components/CompactionActivity';

import { html, type TemplateResult } from 'lit';

import type { CompactionActivityRow } from '@texra-ai/worldline/transcript';


/** Render one projected compaction lifecycle as a stable activity row. */
export function formatCompactionActivityTemplate(
  row: CompactionActivityRow,
): TemplateResult {
  return html`<compaction-activity
    .status=${row.block.status}
    .label=${row.label}
  ></compaction-activity>`;
}
