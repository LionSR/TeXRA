/**
 * The one row list of everything that adds tools or agents, which the
 * settings view's Plugins page and the TUI's `/plugins` both render: TeXRA's
 * own plugins (their dashboard cards, availability included), the installed
 * Claude Code and Codex plugins, and the MCP servers of the user's
 * `~/.texra/mcp.json`, listed read-only. Nothing here turns another row on;
 * a card's install and auth commands are looked up here too
 * (`toolTerminalCommand`).
 */
import { Effect } from 'effect';

import { type WorkspaceRoots } from '@texra-ai/worldline';
import {
  InstalledPlugins,
  mcpConfigPathOf,
  readMcpConfig,
  type ExternalToolCheckResult,
  type PluginEnv,
} from '@texra-ai/worldline/host';
import {
  type Plugin,
  ToolRegistry,
  ToolCatalog,
} from '@texra-ai/worldline/plugins';
import { EditorIntegration } from '@texra/hosts/editorIntegration';
import type { CliAgent } from '@texra/shared/pickerOptions';
import type {
  PluginRow,
  ToolCommandKind,
  ToolDashboardItem,
  ToolInstallAction,
} from '@texra/shared/settingsView/settingsViewMessages';
import { codingAgent } from '@texra/tools/agentCli/externalAgents';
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
  const action = card.setup.actions.find(
    (each): each is Extract<ToolInstallAction, { kind: ToolCommandKind }> =>
      each.kind === commandKind,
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
const buildToolDashboardItems = Effect.fn('buildToolDashboardItems')(function* (
  results: readonly ExternalToolCheckResult[],
) {
  const editor = yield* EditorIntegration;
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
    const { actions, configNotes } = card.setup ?? { actions: [] };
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
});

/**
 * The coding-agent CLIs found on this machine: the plugins that run an
 * external agent a new task can start (`codingAgent`), whose availability
 * probe found their CLI. What the Models page lists under its subscriptions
 * and the welcome page under its models, with the probe's detail and whether
 * the plugin is on.
 */
export const detectedAgentClis = Effect.fn('detectedAgentClis')(function* (
  results: readonly ExternalToolCheckResult[],
) {
  const resultById = new Map(results.map((result) => [result.id, result]));
  const disabled = yield* Effect.flatMap(
    ToolCatalog,
    (catalog) => catalog.disabled,
  );
  // cast: the table holds TeXRA's list as listed, each entry a `TexraPlugin`.
  const plugins = [
    ...(yield* ToolRegistry).entries.values(),
  ] as readonly TexraPlugin[];
  return plugins.flatMap((plugin): CliAgent[] => {
    const launchesAgent = Object.keys(plugin.externalAgents ?? {}).some(
      (name) => codingAgent(name) !== undefined,
    );
    const result = resultById.get(plugin.id);
    if (!launchesAgent || result?.status !== 'available') return [];
    return [
      {
        id: plugin.id,
        name: plugin.dashboard?.name ?? plugin.id,
        detail: result.statusDetail ?? '',
        enabled: !disabled.has(plugin.id),
      },
    ];
  });
});

/** The roots a plugins page reads: the install record and switches in its
 *  global state, the managed plugins under its global storage, and its
 *  folder and configuration for the availability probes. */
export type PluginPageRoots = Pick<
  WorkspaceRoots,
  'workspace' | 'config' | 'globalState' | 'globalStorage' | 'storageRoot'
>;

/**
 * Build the rows from the availability `results` the caller holds or
 * probed, and what the MCP config file's invalid entries raise; an
 * unreadable or invalid `mcp.json` lists no servers and says why in
 * `mcpWarnings`.
 */
export const buildPluginRows = Effect.fn('buildPluginRows')(function* (
  inputs: PluginEnv & Pick<WorkspaceRoots, 'storageRoot'>,
  results: readonly ExternalToolCheckResult[],
) {
  // The three loads are independent.
  const [items, installed, mcp] = yield* Effect.all(
    [
      buildToolDashboardItems(results),
      InstalledPlugins.list([], inputs),
      readMcpConfig(mcpConfigPathOf(inputs.storageRoot)),
    ],
    { concurrency: 'unbounded' },
  );

  const rows: PluginRow[] = [
    ...items.map((item): PluginRow => ({
      kind: 'texra',
      item,
    })),
    ...installed.map((plugin): PluginRow => {
      const recorded = {
        name: plugin.name,
        source: plugin.source,
        commit: plugin.commit,
        version: plugin.version,
        enabled: plugin.enabled,
      };
      return {
        kind: 'installed',
        plugin:
          'problem' in plugin
            ? { ...recorded, problem: plugin.problem }
            : {
                ...recorded,
                trusted: plugin.trusted,
                code: [...plugin.code],
                skillCount: plugin.skillCount,
                commandCount: plugin.commandCount,
                agentCount: plugin.agentCount,
                programs: [...plugin.programs],
                mcpServers: [...plugin.mcpServers],
              },
      };
    }),
    ...(mcp?.servers ?? []).map((server): PluginRow => ({
      kind: 'mcp',
      name: server.name,
      command: [server.command, ...server.args].join(' '),
    })),
  ];
  return { rows, mcpWarnings: mcp?.warnings ?? [] };
});
