// `/plugins`: the one row list the settings view's Plugins page renders
// (`@texra/controllers/settingsView/pluginRows`). Enter switches a TeXRA plugin or
// an installed plugin on or off. MCP servers are listed read-only.

import { joinFacts } from '@texra-ai/worldline/schemas';
import { Effect } from 'effect';

import { ToolCatalog } from '@texra-ai/worldline/plugins';
import { InstalledPlugins, ToolAvailability } from '@texra-ai/worldline/host';
import { ToneLine } from '@cli/tui/ui/ToneLine';
import { buildPluginRows } from '@texra/controllers/settingsView/pluginRows';
import type { PluginRow } from '@texra/shared/settingsView/settingsViewMessages';
import {
  PLUGINS_PAGE,
  pluginRowKey,
  pluginRowName,
  pluginRowProblem,
  pluginRowState,
  pluginRowSummary,
  pluginRowToggle,
} from '@ui/copy/plugins';
import { PLUGINS_TUI } from '../commands/pluginsCopy';

import { AsyncListForm } from './_shared/ListForm';
import { useChatProcess } from '../chatProcess';

interface PluginsListFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
  /** Told why a toggle could not be saved. */
  readonly onError: (error: unknown) => void;
}

function rowDescription(row: PluginRow): string {
  return joinFacts([
    pluginRowState(row),
    pluginRowSummary(row),
    pluginRowProblem(row),
  ]);
}

export function PluginsListForm(
  props: PluginsListFormProps,
): React.JSX.Element {
  const { roots } = useChatProcess();

  const toggle = (row: PluginRow, action: 'enable' | 'disable') => {
    // A plugin's bundled agents follow its switch (`pluginCatalogLayer`).
    if (row.kind === 'texra')
      return Effect.flatMap(ToolCatalog, (catalog) =>
        catalog.setEnabled(row.item.id, action === 'enable'),
      );
    if (row.kind === 'installed')
      return action === 'disable'
        ? InstalledPlugins.disable(row.plugin.name)
        : InstalledPlugins.enable(row.plugin.name);
    return Effect.void;
  };

  return (
    <AsyncListForm<Effect.Success<ReturnType<typeof buildPluginRows>>, string>
      title="/plugins"
      compactTitle={PLUGINS_TUI.compactTitle}
      loadingLabel={PLUGINS_PAGE.loading}
      load={() =>
        Effect.flatMap(
          Effect.flatMap(ToolAvailability, (availability) =>
            availability.refresh(roots.workspace),
          ),
          (results) => buildPluginRows(roots, results),
        )
      }
      list={(data) => ({
        items: data.rows.map((row) => ({
          value: pluginRowKey(row),
          label: pluginRowName(row),
          description: rowDescription(row),
          disabled: pluginRowToggle(row) === null,
        })),
        detail:
          data.mcpWarnings.length === 0 ? undefined : (
            <ToneLine tone="warning" text={data.mcpWarnings.join(' ')} />
          ),
      })}
      emptyMessage={PLUGINS_PAGE.empty}
      availableRows={props.availableRows}
      description={PLUGINS_TUI.description}
      action={PLUGINS_TUI.switchAction}
      onSelect={(value, { data, update }) => {
        const row = data.rows.find(
          (candidate) => pluginRowKey(candidate) === value,
        );
        const action = row && pluginRowToggle(row);
        if (action) update(toggle(row, action), props.onError);
      }}
      onCancel={props.onClose}
    />
  );
}
