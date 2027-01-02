// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import type { ExternalToolCheckResult } from '@texra-ai/worldline/host';
import { ToolCatalog, ToolRegistry } from '@texra-ai/worldline/plugins';
import { externalAgentOf, type RunIdentity } from '@texra-ai/worldline/schemas';
import type { CliAgent } from '@texra/shared/pickerOptions';
import type { TexraPlugin } from '@texra/tools/texraPlugin';

// Local imports - coding agent plugins
import { antigravity } from './antigravityPlugin';
import { claudeAgent } from './claudeAgentPlugin';
import { codexCloud } from './codexCloudPlugin';
import { codex } from './codexPlugin';

/** In dashboard order. Each plugin declares its agent, model defaults,
 * model picker and sign-in instructions together. */
export const CODING_AGENT_PLUGINS = Object.freeze([
  codex,
  codexCloud,
  claudeAgent,
  antigravity,
]);

const agents = Object.freeze(
  Object.fromEntries(
    CODING_AGENT_PLUGINS.flatMap((plugin) =>
      Object.keys(plugin.externalAgents ?? {}).map(
        (name) =>
          [
            name,
            Object.freeze({
              id: plugin.id,
              label: plugin.dashboard.name,
              defaultModel: plugin.defaultModel,
              listModels: plugin.listModels,
              remote: plugin.remote === true,
              // A coding agent brings its own prompt, tools and sign-in.
              // TeXRA adds only the way to talk to its other sessions.
              launch: (model?: string | null) => ({
                externalAgent: name,
                model: model?.trim() || plugin.defaultModel,
                chat: {
                  label: name,
                  system: '',
                  tools: plugin.remote ? [] : ['sessions'],
                },
              }),
            }),
          ] as const,
      ),
    ),
  ),
);

/** Registered names for the agent flag and the Bot's tool schema. */
export const CodingAgentName = Schema.Literals(
  Object.freeze(Object.keys(agents)),
);

/** The coding agent registered as `name`, if there is one. */
export const codingAgent = (name: string) =>
  Object.hasOwn(agents, name) ? agents[name] : undefined;

/**
 * The coding-agent CLIs found on this machine: the plugins that run an
 * external agent a new task can start (`codingAgent`), whose availability
 * probe found their CLI.
 */
export const detectedAgentClis = Effect.fn('detectedAgentClis')(function* (
  results: readonly ExternalToolCheckResult[],
) {
  const resultById = new Map(results.map((result) => [result.id, result]));
  const disabled = yield* (yield* ToolCatalog).disabled;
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

/** Only a conversation names its plugin in the stored identity.
 * A tool's child names the agent alone and cannot resume its thread. */
export function runCodingAgent(identity: RunIdentity) {
  if (identity.kind !== 'agent' || !identity.tool) return undefined;
  const { name, plugin } = externalAgentOf(identity.tool);
  return plugin === codingAgent(name)?.id && plugin !== undefined
    ? name
    : undefined;
}

/** The task configuration shared by the GUI, CLI and Bot. */
export type CodingAgentLaunch = ReturnType<(typeof agents)[string]['launch']>;
