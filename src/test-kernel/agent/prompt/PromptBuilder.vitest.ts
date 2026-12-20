// Node imports
import { join } from 'node:path';

// Third-party imports
import { it } from '@effect/vitest';
import { Effect, FileSystem } from 'effect';
import { assert, describe, expect } from 'vitest';

// Local imports
import { buildOpeningSystemPrompt } from '@agent/prompt/PromptBuilder';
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

  // The model reads a plugin's section as its text alone, so an update must
  // name the section by what the model read, never by its internal key, and
  // a changed section must withdraw the text it replaces.
  it('names a replaced or withdrawn section by its opening line', () => {
    const told = {
      sections: {
        'notes plugin': 'Keep notes in notes.md.\nOne line per note.',
        'drafts plugin': 'Draft in drafts/.',
      },
      tools: [],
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
    const { update } = systemTextAt(state, 'Base instructions', {
      ...told,
      sections: { 'notes plugin': 'Keep notes in log.md.' },
    });
    expect(update).toBe(
      [
        'These instructions replace the earlier ones that began "Keep notes in notes.md.":',
        'Keep notes in log.md.',
        'The earlier instructions that began "Draft in drafts/." no longer apply.',
      ].join('\n'),
    );
  });

  // Two sections under one opening line cannot be named apart by it, so
  // removing either withdraws both and restates the one that stays.
  it('restates the survivors of a group that shares an opening line', () => {
    const told = {
      sections: {
        'alpha plugin': '## Workflow\nRecord each edit in changes.md.',
        'beta plugin': '## Workflow\nSave each plot in figures/.',
      },
      tools: [],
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
    const without = (name: string) =>
      systemTextAt(state, 'Base instructions', {
        ...told,
        sections: Object.fromEntries(
          Object.entries(told.sections).filter(([key]) => key !== name),
        ),
      }).update;
    const withdrawn =
      'The earlier instructions that began "## Workflow" no longer apply.';
    expect(without('alpha plugin')).toBe(
      [withdrawn, told.sections['beta plugin']].join('\n'),
    );
    expect(without('beta plugin')).toBe(
      [withdrawn, told.sections['alpha plugin']].join('\n'),
    );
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
