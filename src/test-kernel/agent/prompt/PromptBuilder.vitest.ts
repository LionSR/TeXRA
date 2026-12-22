// Node imports
import { join } from 'node:path';

// Third-party imports
import { it } from '@effect/vitest';
import { Effect, FileSystem } from 'effect';
import { assert, describe, expect } from 'vitest';

// Local imports
import {
  buildOpeningSystemPrompt,
  promptLines,
} from '@agent/prompt/PromptBuilder';
import { systemTextAt } from '@agent/runtime/run/recordedRequest';
import { freshRunState } from '@shared/session/runState';
import { sha256 } from '@utils/core/idHash';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { nodePlatformLayer } from '@test/support/fsTestUtils';

describe('PromptBuilder', () => {
  // A changed agent can keep its name. Repeating the whole catalog would
  // bury the change, and rewriting the opening would break the cached prefix.
  it('updates the description and tools of a named agent in place', () => {
    const agent = {
      name: 'notes:index',
      description: 'List notes',
      tools: ['list'],
    };
    const kept = {
      name: 'notes:format',
      description: 'Format notes',
      tools: [],
    };
    const told = {
      sections: {},
      tools: ['subagent'],
      delegation: { agents: [agent, kept], models: ['demo'] },
    };
    const fresh = freshRunState(0);
    const { system, contextDigest: offeredContext } = systemTextAt(
      fresh,
      'Base instructions',
      told,
    );
    assert(system !== undefined);
    const offeredSystem = sha256(system);
    const state = {
      ...fresh,
      offeredSystem,
      offeredContext,
      contents: { [offeredSystem]: system, [offeredContext]: told },
    };
    const changed = {
      ...agent,
      description: 'Index notes by subject',
      tools: ['lookup'],
    };
    const next = systemTextAt(state, 'Base instructions', {
      ...told,
      delegation: { ...told.delegation, agents: [changed, kept] },
    });
    expect(next.system).toBe(system);
    expect(next.update).toContain(agent.name);
    expect(next.update).toContain(changed.description);
    expect(next.update).toContain('lookup');
    expect(next.update).not.toContain(kept.name);
  });

  // The model knows a section only by its text. A new plugin can reuse
  // a withdrawn heading, and two sections can trade headings in one step.
  it('withdraws earlier instructions before reusing their opening lines', () => {
    const notes = '## Notes\nRecord each edit in changes.md.';
    const plots = '## Plots\nSave each plot in figures/.';
    const told = {
      sections: { 'notes plugin': notes, 'plots plugin': plots },
      tools: [],
    };
    const next = {
      'notes plugin': '## Plots\nSave plots beside their data.',
      'drafts plugin': '## Notes\nKeep one note per draft.',
    };
    const lines = promptLines({ sections: next, tools: [] }, told);
    expect(lines).toStrictEqual([
      'The earlier instructions that began "## Notes" no longer apply.',
      'The earlier instructions that began "## Plots" no longer apply.',
      next['notes plugin'],
      next['drafts plugin'],
    ]);
  });

  it('restates the survivors of a group that shares an opening line', () => {
    const alpha = '## Workflow\nRecord each edit in changes.md.';
    const beta = '## Workflow\nSave each plot in figures/.';
    const told = {
      sections: { 'alpha plugin': alpha, 'beta plugin': beta },
      tools: [],
    };
    const withdrawn =
      'The earlier instructions that began "## Workflow" no longer apply.';
    for (const [name, text] of Object.entries(told.sections)) {
      const now = { sections: { [name]: text }, tools: [] };
      expect(promptLines(now, told)).toStrictEqual([withdrawn, text]);
    }
  });

  it.effect(
    "keeps literal workspace facts and applies the project's instructions last",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const storageRoot = yield* fs.makeTempDirectoryScoped({
          prefix: 'texra-prompt-',
        });
        // A system text may be a model's (a `subagent` call's) and a folder
        // name is the project's: an expression in either must reach the
        // model as written, never run in this process. (No `*` in the folder
        // name: Windows refuses it in a path.)
        const workspace = join(storageRoot, 'ws {{ 7 + 6 }}');
        yield* fs.makeDirectory(workspace);
        // cast: the opening reads only the workspace and the storage root.
        const roots = { workspace, storageRoot } as WorkspaceRoots;
        const system = yield* buildOpeningSystemPrompt('Work in {{ 6 * 7 }}.', {
          cwd: '/work',
          roots,
          textOnly: false,
          offered: ['bash'],
        });
        expect(system).toContain('Work in {{ 6 * 7 }}.');
        expect(system).toContain('Working directory: /work');
        expect(system).toContain('ws {{ 7 + 6 }}');

        // Text-only runs also receive both instruction files.
        yield* fs.writeFileString(
          join(storageRoot, 'AGENTS.md'),
          'Use British spelling.\n',
        );
        yield* fs.writeFileString(
          join(workspace, 'AGENTS.md'),
          'Label equations eq:.\n',
        );
        const text = yield* buildOpeningSystemPrompt('Answer the task.', {
          cwd: '/work',
          roots,
          textOnly: true,
          offered: [],
        });
        expect(text.indexOf('Use British spelling.')).toBeGreaterThan(-1);
        expect(text.indexOf('Label equations eq:.')).toBeGreaterThan(
          text.indexOf('Use British spelling.'),
        );
      }).pipe(Effect.provide(nodePlatformLayer)),
  );
});
