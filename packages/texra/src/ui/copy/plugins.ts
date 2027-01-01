/**
 * The copy of a plugin row (`PluginRow`), which the settings view's Plugins
 * page and the TUI's `/plugins` both print: where it comes from, what it
 * adds, whether it is on, whether it can run here,
 * and which agents use it. A renderer lays these out; it spells none of
 * them itself. The `/plugins` command's own sentences, which spell its
 * slash command and flag, are the terminal's.
 */
import type { PluginRow } from '@texra/shared/settingsView/settingsViewMessages';
import {
  formatResultCount,
  joinFacts,
  type ToolDependencyStatus,
} from '@texra-ai/worldline/schemas';

type InstalledRow = Extract<PluginRow, { kind: 'installed' }>;

const TOOL_DEPENDENCY_STATUS_FALLBACK_LABELS = {
  available: 'Ready',
  'not-found': 'Needs setup',
  unknown: 'Not checked',
} satisfies Record<ToolDependencyStatus, string>;

/** A TeXRA plugin's dependency status in words: the probe's own label when
 *  it gave one, else the status's fallback. */
export function toolDependencyStatusLabel(
  status: ToolDependencyStatus,
  statusLabel: string | undefined,
): string {
  return statusLabel ?? TOOL_DEPENDENCY_STATUS_FALLBACK_LABELS[status];
}

/** The page's own copy. */
export const PLUGINS_PAGE = Object.freeze({
  add: 'Add plugin',
  recheck: 'Re-check',
  openMcpConfig: 'Open mcp.json',
  loading: 'Checking plugins…',
  empty: 'No plugins found.',
  availableToAgents: 'Available to agents',
  update: 'Update',
  remove: 'Remove',
  installInTerminal: 'Install in terminal',
  signIn: 'Sign in',
  installExtension: 'Install extension',
  openInstallPage: 'Open install page',
  setUp: (name: string) => `Set up ${name}`,
  toolsItAdds: 'Tools it adds',
  addPrompt:
    'Add a Claude Code or Codex plugin: github.com/<owner>/<repo>[@ref], a git URL, or a folder; end with --plugin <name> to pick one of a marketplace',
  addPlaceholder: 'github.com/owner/repo',
  /** What an install reports. A source that lists no plugins installs
   *  nothing, and says so, as does a plugin TeXRA cannot run. */
  added: (
    plugins: readonly { readonly name: string; readonly enabled: boolean }[],
  ) => {
    if (plugins.length === 0)
      return 'Nothing was installed: the source lists no plugins.';
    const named = (on: boolean) =>
      plugins.filter(({ enabled }) => enabled === on).map(({ name }) => name);
    const off = named(false);
    return [
      ...(off.length < plugins.length
        ? [`Installed ${named(true).join(', ')} and switched on.`]
        : []),
      ...(off.length > 0
        ? [`Installed ${off.join(', ')}, which TeXRA cannot run yet.`]
        : []),
    ].join(' ');
  },
  /** The MCP config file is edited by hand: a missing one is named. */
  noMcpConfig: (path: string) =>
    `No MCP servers configured yet. Create ${path} (same format as Claude Code's .mcp.json).`,
  mcpOpenFailed: 'Could not open the MCP config file',
  /** What a failed row action is reported under, before its cause. */
  actionFailed: (action: string) => `Plugin ${action} failed`,
});

/** A built-in plugin's name in the Plugins view and shell commands.
 * Installed plugin names cannot contain a colon. */
export const texraPluginName = (id: string) => `texra:${id}`;

/** The row's identity, unique across the three kinds: the page's repeat key
 *  and the TUI's select value. */
export function pluginRowKey(row: PluginRow): string {
  switch (row.kind) {
    case 'texra':
      return texraPluginName(row.item.id);
    case 'installed':
      return `installed:${row.plugin.name}`;
    case 'mcp':
      return `mcp:${row.name}`;
  }
}

/** What flipping the row's switch does, or null when it cannot be flipped.
 *  An installed plugin that is on can always be switched off; switching one
 *  on takes one TeXRA can read and run. An MCP
 *  server is listed only. */
export function pluginRowToggle(row: PluginRow): 'enable' | 'disable' | null {
  switch (row.kind) {
    case 'texra':
      if (row.item.switch === 'always-on') return null;
      return row.item.switch === 'on' ? 'disable' : 'enable';
    case 'installed':
      if (row.plugin.enabled) return 'disable';
      return pluginRunnable(row.plugin) ? 'enable' : null;
    case 'mcp':
      return null;
  }
}

/** Whether TeXRA can read the installed plugin and run what it holds. */
function pluginRunnable(plugin: InstalledRow['plugin']): boolean {
  return !('problem' in plugin) && plugin.code.length === 0;
}

/** A plugin's name with its version, when it states one: how every surface
 *  names an installed plugin (`notes 1.2.0`). */
function pluginNameWithVersion(
  name: string,
  version: string | undefined,
): string {
  return version ? `${name} ${version}` : name;
}

/** The row's name, with an installed plugin's version. */
export function pluginRowName(row: PluginRow): string {
  switch (row.kind) {
    case 'texra':
      return row.item.name;
    case 'installed':
      return pluginNameWithVersion(row.plugin.name, row.plugin.version);
    case 'mcp':
      return row.name;
  }
}

/** What the row adds ("6 tools"), after where it comes from when that is
 *  not TeXRA itself. */
export function pluginRowSummary(row: PluginRow): string {
  switch (row.kind) {
    case 'texra':
      return row.item.tools.length > 0
        ? formatResultCount(row.item.tools.length, 'tool')
        : '';
    case 'installed': {
      const { plugin } = row;
      if ('problem' in plugin) return 'Claude Code or Codex plugin';
      const adds = [
        [plugin.skillCount, 'skill'],
        [plugin.commandCount, 'command'],
        [plugin.agentCount, 'agent'],
        [plugin.programs.length, 'program'],
        [plugin.mcpServers.length, 'MCP server'],
      ] as const;
      const parts = adds
        .filter(([count]) => count > 0)
        .map(([count, noun]) => formatResultCount(count, noun));
      return joinFacts(['Claude Code or Codex plugin', parts.join(', ')]);
    }
    case 'mcp':
      return joinFacts(['MCP server in mcp.json', row.command]);
  }
}

/**
 * The row's on/off state as a word: "on", "off", "always on" for a TeXRA
 * plugin without a switch, and "listed" for an MCP server, which an agent
 * uses by naming its tools.
 */
export function pluginRowState(row: PluginRow): string {
  switch (row.kind) {
    case 'texra':
      return row.item.switch === 'always-on' ? 'always on' : row.item.switch;
    case 'installed':
      return row.plugin.enabled ? 'on' : 'off';
    case 'mcp':
      return 'listed';
  }
}

/**
 * Why the row cannot run here, or null when it can: a missing program,
 * credential or service for a TeXRA plugin, an unreadable or unsupported
 * installed plugin.
 */
export function pluginRowProblem(row: PluginRow): string | null {
  switch (row.kind) {
    case 'texra': {
      const { setup } = row.item;
      return setup === null || setup.status === 'available'
        ? null
        : toolDependencyStatusLabel(setup.status, setup.statusLabel);
    }
    case 'installed':
      if ('problem' in row.plugin) return row.plugin.problem;
      return row.plugin.code.length > 0
        ? `contains ${row.plugin.code.join(', ')}, which TeXRA cannot run yet`
        : null;
    case 'mcp':
      return null;
  }
}
