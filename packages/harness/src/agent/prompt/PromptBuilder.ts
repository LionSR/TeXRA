// Third-party imports
import { Effect, Equal, FileSystem } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports - agent
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { PromptSections } from '@shared/schemas';
import type { SkillCatalogEntry } from '@skills/runtimeSkills';
import type { Plugin } from '@tools/plugins';
import type { PromptSection } from '@tools/toolTable';

// Local imports - utilities
import { type AgentsMdUnread, loadAgentsMd } from '@agent/prompt/agentsMd';
import { buildWorkspaceInfoBlock } from './workspaceInfo';

/**
 * The named sections after the recorded prompt, in order. Each step reads
 * them again so changes to settings, skills and plugins reach the next request.
 */
export function stepInstructions(
  plugins: readonly Pick<Plugin, 'id' | 'prompt'>[],
  skills: readonly SkillCatalogEntry[],
  memory: string | null,
  ctx: Parameters<PromptSection>[0],
): PromptSections['sections'] {
  const sections: Record<string, string> = {};
  if (skills.length)
    sections.skills = `<available_skills>\nEach entry gives a skill's name, description, and the path to its SKILL.md instructions. Relative links in a skill resolve against its own directory.\n${skills.map(({ text }) => text).join('\n')}\n</available_skills>`;
  if (memory !== null) sections.memory = memory;
  for (const { id, prompt } of plugins) {
    const text = prompt?.(ctx);
    if (text) sections[`${id} plugin`] = text;
  }
  return sections;
}

// Keep the order in which the step offers the tools or models.
function namesOutside(names: readonly string[], other: readonly string[]) {
  const known = new Set(other);
  return names.filter((name) => !known.has(name)).join(', ');
}

/** The instructions for the opening prompt. Once the model has seen a
 *  context, send only changes to it after the cached prefix. */
export function promptLines(
  now: PromptSections,
  told?: PromptSections,
): string[] {
  const lines: string[] = [];
  for (const [name, text] of Object.entries(now.sections))
    if (told?.sections[name] !== text) lines.push(text);

  if (told) {
    for (const name of Object.keys(told.sections))
      if (!Object.hasOwn(now.sections, name))
        lines.push(`The earlier ${name} instructions no longer apply.`);
    const added = namesOutside(now.tools, told.tools);
    const removed = namesOutside(told.tools, now.tools);
    if (added) lines.push(`These tools are now available: ${added}.`);
    if (removed)
      lines.push(
        `These tools are no longer available: ${removed}. Do not call them.`,
      );
  }

  // Removing the subagent tool already tells the model it cannot delegate.
  if (!now.delegation) return lines;
  const { agents, models } = now.delegation;
  const previous = told?.delegation;
  if (!previous) lines.push('<delegation_targets>');

  // A plugin can change an agent's description or tools under the same name.
  const remaining = new Map(
    previous?.agents.map((agent) => [agent.name, agent]),
  );
  const entries: string[] = [];
  for (const agent of agents) {
    const { name, description, tools } = agent;
    if (!Equal.equals(remaining.get(name), agent)) {
      entries.push(`- ${name}: ${description}`);
      if (tools.length) entries.push(`  Tools: ${tools.join(', ')}`);
    }
    remaining.delete(name);
  }
  if (entries.length)
    lines.push(
      previous
        ? 'New or updated plugin agents (replace any earlier entries with these names):'
        : 'Installed plugin agents (pass a listed name as `agentName`):',
      entries.join('\n'),
    );
  if (remaining.size)
    lines.push(
      `Agents no longer available: ${[...remaining.keys()].join(', ')}.`,
    );

  // A failed read and an empty list say different things. Only two
  // known lists can be compared by name.
  if (models !== null && previous?.models != null) {
    const added = namesOutside(models, previous.models);
    const withdrawn = namesOutside(previous.models, models);
    const changes = [
      added && `now available: ${added}`,
      withdrawn && `no longer available: ${withdrawn}`,
    ]
      .filter(Boolean)
      .join('; ');
    if (changes) lines.push(`Models for delegation ${changes}.`);
  } else if (models !== previous?.models) {
    const label = previous
      ? 'Available models for delegation'
      : 'Available models';
    const available =
      models === null
        ? 'the list could not be loaded.'
        : models.join(', ') || 'none currently available.';
    lines.push(`${label}: ${available}`);
  }
  if (!previous) lines.push('</delegation_targets>');
  return lines;
}

/**
 * The system text a conversation opens with: its run's own system text,
 * then the user's and project's `AGENTS.md`, and the workspace facts, which
 * a text-only run (one that declares no tools) goes without. Every part
 * reaches the model as written: a run's system text may be a model's (a
 * `subagent` call's) or an installed plugin's, so none of it is a template.
 * What each step's plugins add is appended per request
 * (`stepInstructions`).
 */
export const buildOpeningSystemPrompt = Effect.fn('prompt.openingSystem')(
  function* (
    system: string,
    options: {
      /** The directory the run works in, which `<workspace_info>` states
       *  when it is not the workspace folder. */
      cwd: string | undefined;
      /** The run's session roots: the workspace whose `AGENTS.md` and
       *  `<workspace_info>` it reads, the storage root whose `AGENTS.md`
       *  is the person's own, and the setting slots the `<workspace_info>`
       *  git reads take. */
      roots: WorkspaceRoots;
      /** A run that declares no tools: no workspace facts. */
      textOnly: boolean;
      /** The tools the run's first step offers, by name. */
      offered: readonly string[];
    },
  ): Effect.fn.Return<
    string,
    AgentsMdUnread,
    FileSystem.FileSystem | ChildProcessSpawner
  > {
    const { roots } = options;
    // The two workspace reads are independent; run them together.
    const [agentsMd, workspaceInfo] = yield* Effect.all(
      [
        loadAgentsMd(roots.workspace, roots.storageRoot),
        options.textOnly
          ? Effect.succeed('')
          : buildWorkspaceInfoBlock(
              roots.workspace,
              options.cwd,
              options.offered,
            ),
      ],
      { concurrency: 'unbounded' },
    );
    return [system, agentsMd, workspaceInfo].filter(Boolean).join('\n');
  },
);
