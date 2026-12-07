/**
 * Projects the process's plugins that carry a card (`TexraPlugin`,
 * `@texra/tools/registry`) onto the Tools dashboard, enriched with runtime
 * availability; this controller module keeps that tool-layer dependency out
 * of shared settings-view code.
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  type Plugin,
  ToolRegistry,
  ToolCatalog,
} from '@texra-ai/worldline/plugins';
import type { ExternalToolCheckResult } from '@texra-ai/worldline/host';
import type { EditorIntegrationShape } from '@texra/hosts/editorIntegration';
import type {
  ToolCommandKind,
  ToolInstallAction,
  ToolDashboardItem,
} from '@texra/shared/settingsView/settingsViewMessages';
import type { PluginCard, TexraPlugin } from '@texra/tools/registry';

import { SettingsRequestFailed } from './settingsHostBindings';

/** The card a plugin of TeXRA's list carries (`texraPlugins`), which the
 *  table holds as listed; none for a plugin another list adds. */
const cardOf = (plugin: Plugin | undefined): PluginCard | undefined =>
  // cast: the registry holds TeXRA's plugin list as listed, each a `TexraPlugin`.
  (plugin as TexraPlugin | undefined)?.dashboard;

/**
 * The terminal command, and the terminal's name, of a tool-dashboard
 * install or auth action, looked up from the plugin's card rather than taken
 * from the webview. A tool with no card, or a card with no such command,
 * fails saying which.
 */
export const toolTerminalCommand = Effect.fn('toolTerminalCommand')(function* (
  toolId: string,
  commandKind: ToolCommandKind,
) {
  const noCommand = (reason: string) =>
    new SettingsRequestFailed({
      message: `No ${commandKind} command for tool "${toolId}" (${reason})`,
    });
  const card = cardOf((yield* ToolRegistry).entries.get(toolId));
  if (card?.setup === undefined) return yield* noCommand('unknownTool');
  const kind = commandKind === 'install' ? 'command' : 'auth';
  const action = card.setup.actions.find(
    (each): each is Extract<ToolInstallAction, { command: string }> =>
      each.kind === kind,
  );
  if (action === undefined) return yield* noCommand('missingCommand');
  return { name: `TeXRA: ${card.name}`, command: action.command };
});

/**
 * The tool dashboard's items: the plugins on this process's dashboard (each
 * with a card; one without is not shown and cannot be installed, authed or
 * toggled from it), the built-in ones first, then the probed ones as
 * `results` found them (their `statusDetail` included), each in list order.
 * Only a host with a code editor (VS Code's settings view; not the desktop
 * app or the CLI) gets an "Install Extension" action.
 */
export const buildToolDashboardItems = Effect.fn('buildToolDashboardItems')(
  function* (
    results: readonly ExternalToolCheckResult[],
    editor: EditorIntegrationShape | undefined,
  ) {
    const visible = [...(yield* ToolRegistry).entries.values()].flatMap(
      (plugin) => {
        const card = cardOf(plugin);
        return card === undefined
          ? []
          : [
              {
                card,
                plugin,
                shown: {
                  id: plugin.id,
                  name: card.name,
                  description: card.description,
                  tools: (plugin.tools ?? []).map(
                    ({ definition }) => definition.name,
                  ),
                },
              },
            ];
      },
    );
    const builtinItems: ToolDashboardItem[] = visible
      .filter(({ plugin }) => plugin.availability === undefined)
      .map(({ shown }) => ({ ...shown, setup: null, switch: 'always-on' }));

    const resultById = new Map(results.map((result) => [result.id, result]));

    const disabledIds = yield* Effect.flatMap(
      ToolCatalog,
      (catalog) => catalog.disabled,
    );
    const externalItems: ToolDashboardItem[] = [];
    for (const { card, plugin, shown } of visible) {
      const result = resultById.get(plugin.id);
      if (result === undefined) continue;
      const { status, statusLabel, statusDetail } = result;
      const { actions, configNotes, authNote } = card.setup ?? { actions: [] };
      externalItems.push({
        ...shown,
        setup: {
          status,
          statusLabel,
          // Only a host with an editor gets an "Install Extension" button;
          // the install guide and URL still describe the standalone path
          // (Lean 4's `lake` build, for one).
          installActions: actions.filter(
            (action) => action.kind !== 'extension' || editor !== undefined,
          ),
          configNotes,
          statusDetail,
          authNote,
        },
        switch:
          plugin.toggle === undefined
            ? 'always-on'
            : disabledIds.has(plugin.id)
              ? 'off'
              : 'on',
      });
    }

    return [...builtinItems, ...externalItems];
  },
);
