/**
 * The embedder's composition, `Sessions.layer` (`processLayer.ts`), over a
 * real `nodePlatform` in a temporary directory.
 *
 * Failure modes:
 * - application state lives in memory beside the store the process opens, so
 *   every start digests an MCP server's env values under a new key;
 * - a host that only presents, attached to a session nobody answers from
 *   its view, counts as one that answers, so a tool that asks a person is
 *   started and its request waits for an answer that never comes.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe, expect } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { revisionKey } from '@common/plugins/mcpServers';
import { HARNESS_APP } from '@test/support/FakePlatform';

const embedded = (dir = mkdtempSync(join(tmpdir(), 'texra-embedder-'))) => {
  const platform = nodePlatform({
    storageDir: join(dir, 'storage'),
    workspaceDir: dir,
    settings: HARNESS_APP.settings,
  });
  return {
    open: Effect.flatMap(Sessions, ({ open }) => open(platform.roots)),
    layer: Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: HARNESS_APP.client,
    }),
  };
};

describe('Sessions.layer', () => {
  it.live('keeps application state across a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'texra-embedder-state-'));
    const start = () => revisionKey.pipe(Effect.provide(embedded(dir).layer));
    return Effect.gen(function* () {
      const first = yield* start();
      expect(yield* start()).toBe(first);
    });
  });
});
