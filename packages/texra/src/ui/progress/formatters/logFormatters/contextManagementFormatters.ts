/**
 * Context management message formatters.
 * Displays context management events (compaction, clearing, max_tokens reduction)
 * as native UI elements in the progress view.
 *
 * Uses Lit-native component.
 */

// Third-party imports - Lit template utilities
import { html, type TemplateResult } from 'lit';

// Side-effect import to register the <context-management> custom element
import '@ui/progress/components/ContextManagement';

// Local imports - shared schemas and components
import type { IconName } from '@ui/wa/iconNames';
import type {
  ContextManagementRow,
  StatItem,
} from '@texra-ai/worldline/transcript';

// Local imports - formatter helpers

/** Icon per context-management item key. */
const ITEM_ICONS: Readonly<Record<StatItem['key'], IconName>> = {
  maxTokens: 'arrow-down',
  utilization: 'chart-pie',
  contextWindow: 'window-maximize',
  details: 'circle-info',
};

/**
 * Format context management event as TemplateResult. Which events show at all,
 * their label, and their stat items come from the row.
 */
export function formatContextManagementTemplate(
  row: ContextManagementRow,
): TemplateResult {
  const items = row.items.map((item) => ({
    icon: ITEM_ICONS[item.key],
    label: item.label,
    value: item.value,
  }));

  return html`
    <context-management
      .label=${row.label}
      .items=${items}
    ></context-management>
  `;
}
