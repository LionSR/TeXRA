import { formatResultCount } from '@texra-ai/worldline/schemas';
import { Schema } from 'effect';
import type { SelectItem } from '@cli/tui/ui/Select';
import {
  CliConfigGroupSchema,
  type CliConfigGroup,
  type TexraSettingRow,
} from '@texra/shared/settings/settingSurfaces';

/** Whether a picked value names a `/config` group, not a linked form. */
export const isConfigGroup = Schema.is(CliConfigGroupSchema);

const CONFIG_CATEGORY_LABELS: Readonly<Record<CliConfigGroup, string>> = {
  git: 'Git',
  // What a task's agents may do, and the external coding agents' options.
  agents: 'Tasks and agents',
  model: 'Models and providers',
  latexdiff: 'latexdiff',
  tools: 'Tools',
};

export function configCategoryLabel(category: CliConfigGroup): string {
  return CONFIG_CATEGORY_LABELS[category];
}

export function buildConfigCategoryItems(
  entries: readonly TexraSettingRow[],
): Array<SelectItem<string>> {
  const counts = new Map<CliConfigGroup, number>();
  for (const { surfaces } of entries) {
    const group = surfaces.cliConfig;
    if (group !== undefined) counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  return Array.from(counts, ([category, count]) => ({
    value: category,
    label: configCategoryLabel(category),
    description: formatResultCount(count, 'setting'),
  }));
}
