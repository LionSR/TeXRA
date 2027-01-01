/**
 * The embedder's composition, `Sessions.layer` (`processLayer.ts`), over a
 * real `nodePlatform` in a temporary directory.
 *
 * Failure modes:
 * - application state lives in memory beside the store the process opens, so
 *   every start digests an MCP server's env values under a new key;
 * - a host that only presents, attached to a session nobody answers from
 *   its view, counts as one that answers, so a tool that asks a person is
 *   started and its request waits for an answer that never comes;
 * - a run keeps the API key it started with, so a retry after the person
 *   corrects it, in the client's environment or the project's `.env`, sends
 *   the rejected key again.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from '@effect/vitest';
import { Effect, Layer, Queue, Stream } from 'effect';
import { describe, expect } from 'vitest';

import { ModelFetch, Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { revisionKey } from '@common/plugins/mcpServers';
import { runViewOf } from '@shared/session/sessionView';
import { HARNESS_APP } from '@test/support/FakePlatform';

const embedded = (dir = mkdtempSync(join(tmpdir(), 'texra-embedder-'))) => {
  const platform = nodePlatform({
    storageDir: join(dir, 'storage'),
    workspaceDir: dir,
    settings: HARNESS_APP.settings,
  });
  return {
    dir,
    open: Effect.flatMap(Sessions, ({ open }) => open(platform.roots)),
    layer: Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: HARNESS_APP.client,
    }),
  };
};

describe('Sessions.layer', () => {
  it.live('binds a retry with the keys as they stand then', () => {
    const { dir, open, layer } = embedded();
    return Effect.gen(function* () {
      const sent = yield* Queue.unbounded<string | null>();
      const rejects: typeof fetch = (input, init) => {
        const { headers } = new Request(input, init);
        Queue.offerUnsafe(sent, headers.get('authorization'));
        return Promise.resolve(
          Response.json(
            { type: 'error', error: { type: 'authentication_error' } },
            { status: 401 },
          ),
        );
      };
      yield* Effect.gen(function* () {
        const session = yield* open;
        const { runId } = yield* session.start({
          system: 'Reply.',
          instruction: 'Hello',
          model: 'anthropic/claude-opus-5-6',
          interactive: true,
          apiKeys: { ANTHROPIC_API_KEY: 'old' },
        });
        // The view can lag the request that was sent.
        const failed = Effect.andThen(
          session.drained,
          session.view.changes.pipe(
            Stream.filter(
              (view) =>
                runViewOf(view.listing, runId)?.actions.includes('retry') ===
                true,
            ),
            Stream.runHead,
          ),
        );
        expect(yield* Queue.take(sent)).toBe('Bearer old');
        yield* failed;
        yield* session.request({
          kind: 'run.retry',
          runId,
          apiKeys: { ANTHROPIC_API_KEY: 'new' },
        });
        expect(yield* Queue.take(sent)).toBe('Bearer new');
        yield* failed;
        // A client whose environment holds no key takes none away.
        yield* session.request({ kind: 'run.retry', runId, apiKeys: {} });
        expect(yield* Queue.take(sent)).toBe('Bearer new');
        yield* failed;
        writeFileSync(join(dir, '.env'), 'ANTHROPIC_API_KEY=project');
        yield* session.request({ kind: 'run.retry', runId });
        expect(yield* Queue.take(sent)).toBe('Bearer project');
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.provide(layer, Layer.succeed(ModelFetch)(rejects)),
        ),
      );
    });
  });

  it.live('keeps application state across a restart', () => {
    const dir = mkdtempSync(join(tmpdir(), 'texra-embedder-state-'));
    const start = () => revisionKey.pipe(Effect.provide(embedded(dir).layer));
    return Effect.gen(function* () {
      const first = yield* start();
      expect(yield* start()).toBe(first);
    });
  });
});
