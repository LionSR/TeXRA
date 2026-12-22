// Node imports
import { isPromise } from 'node:util/types';

// Third-party imports
import { Effect, Equal, FileSystem } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports - agent
import { failPlugin, PluginError } from '@common/plugins/pluginManifest';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { PromptSections } from '@shared/schemas';
import type { SkillCatalogEntry } from '@skills/runtimeSkills';
import type { Plugin } from '@tools/plugins';
import type { PromptSection } from '@tools/toolTable';

// Local imports - utilities
import { type AgentsMdUnread, loadAgentsMd } from '@agent/prompt/agentsMd';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { buildWorkspaceInfoBlock } from './workspaceInfo';

/**
 * The named sections after the recorded prompt, in order. Each step reads
 * them again so changes to settings, skills and plugins reach the next request.
 */
export const stepInstructions = Effect.fn('prompt.stepInstructions')(function* (
  plugins: readonly Pick<Plugin, 'id' | 'prompt'>[],
  skills: readonly SkillCatalogEntry[],
  memory: string | null,
  /** The run's scratch directory, or null for a run without one. */
  scratch: string | null,
  { offered, config }: Parameters<PromptSection>[0],
): Effect.fn.Return<PromptSections['sections'], PluginError> {
  const sections: Record<string, string> = {};
  if (skills.length)
    sections.skills = `<available_skills>\nEach entry gives a skill's name, description, and the path to its SKILL.md instructions. Relative links in a skill resolve against its own directory.\n${skills.map(({ text }) => text).join('\n')}\n</available_skills>`;
  if (memory !== null) sections.memory = memory;
  if (scratch !== null)
    sections.scratch = `<scratch_directory path="${scratch}">
A directory of your own, outside the project, for files that are steps toward a result: one-off scripts, intermediate data, logs, test builds, a copy of the project to try something in. Put them there by absolute path, not in the project or the system's temporary directory. Give each piece of work a subdirectory with a short descriptive name. The directory is deleted with this conversation, so put what the user asked for or should keep in the project. Every agent has its own: give another agent the absolute path of a file it needs.
</scratch_directory>`;
  for (const { id, prompt } of plugins) {
    if (prompt === undefined) continue;
    // A JavaScript plugin can keep or edit its arguments. The step records
    // these names and the next plugin needs the same offer.
    const text = yield* Effect.try({
      try: () => {
        const value: unknown = prompt({ offered: [...offered], config });
        // An async prompt is invalid even if it never finishes. Handle its
        // rejection before the fiber can yield or be interrupted.
        if (isPromise(value)) void value.catch(() => undefined);
        return value;
      },
      catch: (cause) =>
        new PluginError({
          message: `The prompt for ${id} failed: ${toErrorMessage(cause)}`,
          cause,
        }),
    });
    if (typeof text !== 'string')
      return yield* failPlugin(
        `The prompt for ${id} must return a string synchronously.`,
      );
    if (text !== '') sections[`${id} plugin`] = text;
  }
  return sections;
});

// Keep the order in which the step lists the names.
function namesOutside(names: readonly string[], other: readonly string[]) {
  const known = new Set(other);
  return names.filter((name) => !known.has(name)).join(', ');
}

// A plugin can change an agent or a program without renaming it.
function changedEntries<T extends { readonly name: string }>(
  now: readonly T[],
  told: readonly T[],
) {
  const remaining = new Map(told.map((entry) => [entry.name, entry]));
  const updated: T[] = [];
  for (const entry of now) {
    if (!Equal.equals(remaining.get(entry.name), entry)) updated.push(entry);
    remaining.delete(entry.name);
  }
  return { updated, removed: [...remaining.keys()].join(', ') };
}

/** The programs a run can start, one per line, as tool descriptions and
 *  updates list them. */
export const programLines = (
  programs: NonNullable<PromptSections['script']>['programs'],
): string =>
  programs
    .map(({ name, description }) => `- \`${name}\`: ${description}`)
    .join('\n');

// A section reaches the model as its text alone, so an update names the
// earlier one by the line it opened with, never by its key.
const opening = (text: string) => text.trim().split('\n', 1)[0];

/** The instructions for the opening prompt. Once the model has seen a
 *  context, send only changes to it after the cached prefix. */
export function promptLines(
  now: PromptSections,
  told?: PromptSections,
): string[] {
  const lines: string[] = [];
  // A new section can reuse any old opening. Withdraw all affected
  // openings first, then restate even unchanged sections that shared one.
  const withdrawn = new Set<string>();
  for (const [name, text] of Object.entries(told?.sections ?? {}))
    if (now.sections[name] !== text) withdrawn.add(opening(text));
  for (const first of withdrawn)
    lines.push(
      `The earlier instructions that began "${first}" no longer apply.`,
    );
  for (const [name, text] of Object.entries(now.sections))
    if (told?.sections[name] !== text || withdrawn.has(opening(text)))
      lines.push(text);

  if (told) {
    const added = namesOutside(now.tools, told.tools);
    const removed = namesOutside(told.tools, now.tools);
    if (added) lines.push(`These tools are now available: ${added}.`);
    if (removed)
      lines.push(
        `These tools are no longer available: ${removed}. Do not call them.`,
      );
  }

  // The script tool's description lists these when it first appears, or the
  // program tool's where there is no script. Keep the cached text and send
  // changes even when this run cannot delegate.
  if (now.script && told?.script) {
    const added = namesOutside(now.script.modules, told.script.modules);
    const gone = namesOutside(told.script.modules, now.script.modules);
    if (added) lines.push(`Modules now available: ${added}.`);
    if (gone) lines.push(`Modules no longer available: ${gone}.`);
    const { updated, removed } = changedEntries(
      now.script.programs,
      told.script.programs,
    );
    if (updated.length)
      lines.push(
        'New or updated programs (replace earlier entries with these names):',
        programLines(updated),
      );
    if (removed) lines.push(`Programs no longer available: ${removed}.`);
  }

  // Removing the subagent tool already tells the model it cannot delegate.
  if (!now.delegation) return lines;
  const { agents, models } = now.delegation;
  const previous = told?.delegation;
  if (!previous) lines.push('<delegation_targets>');

  const { updated, removed } = changedEntries(agents, previous?.agents ?? []);
  if (updated.length) {
    lines.push(
      previous
        ? 'New or updated plugin agents (replace any earlier entries with these names):'
        : 'Installed plugin agents (pass a listed name as `agentName`):',
    );
    for (const { name, description, tools } of updated) {
      lines.push(`- ${name}: ${description}`);
      if (tools.length) lines.push(`  Tools: ${tools.join(', ')}`);
    }
  }
  if (removed) lines.push(`Agents no longer available: ${removed}.`);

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
