// Node imports
import { mkdirSync, writeFileSync } from 'node:fs';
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
      tools: ['agent'],
      delegation: { agents: [agent, kept], models: ['demo'] },
    };
    const fresh = freshRunState(0);
    const { system } = systemTextAt(fresh, 'Base instructions', told);
    assert(system !== undefined);
    const offeredSystem = sha256(system);
    const offeredContext = sha256(told);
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

  it.effect(
    "leaves the run's system text and the workspace's own facts as written",
    () =>
      Effect.gen(function* () {
        const storageRoot =
          yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
            prefix: 'texra-prompt-',
          });
        // A system text may be a model's (an `agent` call's) and a folder
        // name is the project's: an expression in either must reach the
        // model as written, never run in this process. (No `*` in the folder
        // name: Windows refuses it in a path.)
        const workspace = join(storageRoot, 'ws {{ 7 + 6 }}');
        mkdirSync(workspace);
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
      }).pipe(Effect.provide(nodePlatformLayer)),
  );
  it.effect(
    "carries the person's own AGENTS.md with the project's, the project's last",
    () =>
      Effect.gen(function* () {
        const storageRoot =
          yield* (yield* FileSystem.FileSystem).makeTempDirectoryScoped({
            prefix: 'texra-prompt-',
          });
        const workspace = join(storageRoot, 'project');
        mkdirSync(workspace);
        writeFileSync(
          join(storageRoot, 'AGENTS.md'),
          'Use British spelling.\n',
        );
        writeFileSync(join(workspace, 'AGENTS.md'), 'Label equations eq:.\n');
        // cast: the opening reads only the workspace and the storage root.
        const roots = { workspace, storageRoot } as WorkspaceRoots;
        const system = yield* buildOpeningSystemPrompt('Answer the task.', {
          cwd: '/work',
          roots,
          textOnly: true,
          offered: [],
        });
        expect(system.indexOf('Use British spelling.')).toBeGreaterThan(-1);
        expect(system.indexOf('Label equations eq:.')).toBeGreaterThan(
          system.indexOf('Use British spelling.'),
        );
      }).pipe(Effect.provide(nodePlatformLayer)),
  );
});
