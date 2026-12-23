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
import { ToolRegistry, ToolCatalog } from '@texra-ai/worldline/plugins';
import { EditorIntegration } from '@texra/hosts/editorIntegration';
import type { CliAgent } from '@texra/shared/pickerOptions';
import type {
  PluginRow,
  ToolCommandKind,
  ToolDashboardItem,
  ToolInstallAction,
} from '@texra/shared/settingsView/settingsViewMessages';
import { preferredInstallCommand } from '@texra/tools/agentCli/availabilityProbes';
import { codingAgent } from '@texra/tools/agentCli/externalAgents';
import type { PluginCard, TexraPlugin } from '@texra/tools/registry';

import { SettingsRequestFailed } from './settingsHostBindings';

/** The card a plugin of TeXRA's list carries (`texraPlugins`), which the
 *  table holds as listed; none for a plugin another list adds. */
const cardOf = (plugin: TexraPlugin | undefined): PluginCard | undefined =>
  plugin?.dashboard;

/** The steps `card` offers on this machine: its install command chosen. */
const setupActions = (card: PluginCard) =>
  Effect.forEach(
    card.setup?.actions ?? [],
    (action): Effect.Effect<ToolInstallAction> =>
      action.kind === 'install'
        ? Effect.map(preferredInstallCommand(action.commands), (command) => ({
            kind: 'install',
            command,
          }))
        : Effect.succeed(action),
  );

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
  const action = (yield* setupActions(card)).find(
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
  const { disabled } = yield* ToolCatalog;
  const disabledIds = yield* disabled;
  const found = new Map(results.map((result) => [result.id, result]));
  const builtin: ToolDashboardItem[] = [];
  const probed: ToolDashboardItem[] = [];
  for (const plugin of (yield* ToolRegistry).entries.values()) {
    const card = cardOf(plugin);
    if (card === undefined) continue;
    const item = {
      id: plugin.id,
      name: card.name,
      description: card.description,
      tools: (plugin.tools ?? []).map(({ definition }) => definition.name),
      switch:
        plugin.toggle === undefined
          ? 'always-on'
          : disabledIds.has(plugin.id)
            ? 'off'
            : 'on',
    } as const;
    if (plugin.availability === undefined) {
      builtin.push({ ...item, setup: null });
      continue;
    }
    const result = found.get(plugin.id);
    if (result === undefined) continue;
    const { status, statusLabel, statusDetail } = result;
    const actions = yield* setupActions(card);
    probed.push({
      ...item,
      setup: {
        status,
        statusLabel,
        // Only a host with an editor gets an "Install Extension" button;
        // the install guide and URL still describe the standalone path
        // (Lean 4's `lake` build, for one).
        installActions: actions.filter(
          (action) => action.kind !== 'extension' || editor !== undefined,
        ),
        configNotes: card.setup?.configNotes,
        statusDetail,
      },
    });
  }
  return [...builtin, ...probed];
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
  const plugins: readonly TexraPlugin[] = [
    ...(yield* ToolRegistry).entries.values(),
  ];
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
 *  folder. */
export type PluginPageRoots = Pick<
  WorkspaceRoots,
  'workspace' | 'globalState' | 'globalStorage' | 'storageRoot'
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
        origin: plugin.origin,
        path: plugin.path,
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
