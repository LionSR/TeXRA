/**
 * The tools one step offers, from the catalog entries it pinned, in this order:
 *
 * 1. The declared tools, in declaration order. An MCP server's
 * (`mcp__<server>__<tool>`, or `mcp__<server>__*` for all it lists) come from
 * the loaded plugin the declaration names.
 *
 * 2. The injected tools not already declared: the plugins' (`injected`), and
 * every tool of an installed plugin. The script-only functions
 * (`scriptGlobal.withScript`) come with `script`, recorded as offered and never
 * sent. When the step offers `script`, its requests send `script` alone of
 * these; every other tool is called from inside a script.
 *
 * 3. The run's own tools (caller-supplied, and the structured-output terminal
 * tool), each replacing a same-named entry.
 *
 * Dispatch runs offered tools only. Disabled and unavailable plugins and
 * capabilities the host does not serve are withheld silently: a launch declares
 * every tool it could use, and the plugin list says which plugins are not
 * available and why. A child resolves like any other run: its launcher's tools
 * do not bound it.
 */

import { Context, Effect } from 'effect';

import type { PluginToolServices } from '@tools/toolServices';
import type { ITool } from '@tools/core/ToolTypes';
import { mcpPluginId } from '@common/plugins/mcpServers';
import { isInstalledPluginId } from '@common/plugins/pluginLoad';
import { SessionRoots } from '@platform/workspaceRoots';
import {
  isMcpServerWildcard,
  mcpServerOfToolName,
} from '@shared/tools/toolDisplayName';
import {
  RUN_TOOLS_PLUGIN,
  SCRIPT_TOOL_NAME,
  sameIdentity,
  type OfferedTool,
} from '@shared/schemas';
import {
  toolEntry,
  type HeldPlugins,
  type ToolEntry,
} from '@tools/catalogEntries';
import { ToolAvailability } from '@tools/toolAvailability';
import { ToolRegistry } from '@tools/toolTable';

/**
 * The host capabilities a session's host serves now (`ITool.hostCapability`
 * names one), by the session's storage root: what a plugin whose tools need one
 * serves from its process layer. A plugin that serves none offers its gated
 * tools nowhere.
 */
export class HostCapabilities extends Context.Service<
  HostCapabilities,
  { readonly of: (storage: string) => ReadonlySet<string> }
>()('@texra-ai/worldline/agent/HostCapabilities') {}

export interface StepToolInputs {
  /** The tool names the run declares (`AgentConfig.tools`, or a script's). */
  readonly tools: readonly string[];
  /** What the session's host serves now, read live each step: a tool that
   *  needs a capability missing here is withheld. */
  readonly hostCapabilities: ReadonlySet<string>;
  /** Tools only this run holds, laid over the resolved list (step 3). */
  readonly runTools: readonly ITool<Error, PluginToolServices>[];
  /** Whether the plugins' injected tools join (step 2). */
  readonly injectTools: boolean;
  /** Whether the installed plugins' tools join (step 2): a top-level run's,
   *  a `self()` child's. */
  readonly injectInstalled: boolean;
  /** The loaded plugins the run holds, from its open. */
  readonly held: HeldPlugins;
}

/** The tool a step may dispatch, paired with the declaration it records
 *  and the identity and visibility it checks on a resume. */
export interface StepTool {
  readonly tool: ToolEntry['tool'];
  readonly declaration: ToolEntry['declaration'];
  readonly offer: OfferedTool;
}

/** Resolve the tools one step offers from the catalog entries it pinned,
 *  reading the settings and the probes of the session it runs in. */
export const resolveStepTools = Effect.fn('resolveStepTools')(function* (
  catalog: ReadonlyMap<string, ToolEntry>,
  input: StepToolInputs,
  recorded: readonly OfferedTool[] | null,
) {
  const table = yield* ToolRegistry;
  const roots = yield* SessionRoots;
  const warnings: string[] = [];
  const injected = input.injectTools
    ? [...table.entries.values()].flatMap((plugin) => plugin.injected ?? [])
    : [];
  const missing = yield* ToolAvailability.missing(roots.workspace);
  // Each server's enabled names, in catalog order: an installed plugin's under
  // the server, a configured server's under its plugin id.
  const scriptOnly = new Set<string>();
  const installed = new Map<string, string[]>();
  const configured = new Map<string, string[]>();
  const index = (groups: Map<string, string[]>, key: string, name: string) =>
    groups.set(key, [...(groups.get(key) ?? []), name]);
  for (const [name, { plugin, tool }] of catalog) {
    if (missing.has(plugin)) continue;
    if (tool.scriptGlobal?.withScript === true) scriptOnly.add(name);
    if (isInstalledPluginId(plugin)) {
      if (input.injectInstalled) injected.push(name);
      const server = mcpServerOfToolName(name);
      if (server !== undefined) index(installed, server, name);
    } else if (input.held.loaded.has(plugin)) index(configured, plugin, name);
  }

  // A server the run names but could not get (not configured, or failed to
  // start) is reported once.
  const expandDeclared = (name: string): readonly string[] => {
    const server = mcpServerOfToolName(name);
    if (server === undefined) return [name];
    const pinned = installed.get(server);
    if (pinned) return isMcpServerWildcard(name) ? pinned : [name];
    const id = mcpPluginId(server);
    const held = input.held.loaded.get(id);
    const failure = held
      ? held.failure
      : `MCP server "${server}" is not configured in the MCP config`;
    if (failure !== undefined) {
      const message = `${failure}; its tools are not offered.`;
      if (!warnings.includes(message)) warnings.push(message);
      return [];
    }
    const names = configured.get(id) ?? [];
    if (isMcpServerWildcard(name)) return names;
    if (!names.includes(name))
      warnings.push(`MCP server "${server}" lists no tool named ${name}.`);
    return [name];
  };

  const selected = new Map<string, ToolEntry>();
  const offer = (name: string, declared: boolean): void => {
    if (selected.has(name)) return;
    const entry = catalog.get(name);
    if (!entry) {
      // A name with no registration is a configuration error. One whose plugin
      // is switched off is withheld quietly; an MCP name was reported above.
      if (!table.get(name) && mcpServerOfToolName(name) === undefined)
        warnings.push(
          `${declared ? 'Declared' : 'Injected'} tool not found in registry: ${name}`,
        );
      return;
    }
    const { tool, plugin } = entry;
    if (missing.has(plugin)) return;
    if (
      tool.hostCapability !== undefined &&
      !input.hostCapabilities.has(tool.hostCapability)
    )
      return;
    selected.set(name, entry);
  };
  for (const name of [...new Set(input.tools)].flatMap(expandDeclared))
    offer(name, true);
  for (const name of injected) offer(name, false);
  // A script's functions come with the script tool.
  const hasScript = selected.has(SCRIPT_TOOL_NAME);
  if (hasScript) for (const name of scriptOnly) offer(name, false);

  // Replacing a key preserves its position in the offer.
  for (const tool of input.runTools) {
    const { name } = tool.definition;
    if (selected.has(name) || table.get(name)) {
      warnings.push(`Run-scoped tool "${name}" shadows an existing tool.`);
    }
    selected.set(name, toolEntry(RUN_TOOLS_PLUGIN, tool, RUN_TOOLS_PLUGIN));
  }
  const registry = new Map<string, StepTool>();
  const register = (
    name: string,
    { tool, declaration, ...identity }: ToolEntry,
    sent: boolean,
  ) =>
    registry.set(name, {
      tool,
      declaration,
      offer: { name, ...identity, sent },
    });
  if (recorded === null) {
    for (const [name, entry] of selected)
      register(
        name,
        entry,
        entry.plugin === RUN_TOOLS_PLUGIN ||
          (!scriptOnly.has(name) && (!hasScript || name === SCRIPT_TOOL_NAME)),
      );
  } else {
    // A resumed step takes today's matching tools, in the order and
    // with the visibility the run recorded.
    for (const prior of recorded) {
      const { name } = prior;
      const entry = selected.get(name);
      if (entry && sameIdentity({ name, ...entry }, prior))
        register(name, entry, prior.sent);
      else
        warnings.push(
          entry
            ? `Tool "${name}" changed since this run was offered it; the resumed run does not offer it at this step.`
            : `Tool "${name}" was offered to this run but is no longer available; the resumed run continues without it.`,
        );
    }
  }
  return {
    registry,
    warnings,
    // What else a step takes from a plugin (its programs, its prompt
    // section) is withheld with its tools.
    unavailable: missing,
  };
});
