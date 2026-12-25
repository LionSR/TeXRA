/**
 * The embedder's composition, `Sessions.layer` (`processLayer.ts`), over a
 * real `nodePlatform` in a temporary directory.
 *
 * Failure modes:
 * - the harness replaces the embedder's Effect loggers with its own console
 *   sink, so its log lines reach the process's stdout and never the logger
 *   layer the embedder's program provides;
 * - a start with no key for its model fails as an unexplained `RunFailure`,
 *   or does not say which variable to set;
 * - application state lives in memory beside the store the process opens, so
 *   every start digests an MCP server's env values under a new key;
 * - a host that only presents, attached to a session nobody answers from
 *   its view, counts as one that answers, so an approval-gated run tool is
 *   started and its request waits for an answer that never comes.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from '@effect/vitest';
import { Effect, Layer, Logger, References, Schema } from 'effect';
import { describe, expect, vi } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { defineTool, executed } from '@texra-ai/worldline/plugins';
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
  it.live("logs through the embedder's own logger", () => {
    const lines: string[] = [];
    const captured = Logger.make(({ message }) => {
      for (const part of Array.isArray(message) ? message : [message])
        lines.push(String(part));
    });
    const { open, layer } = embedded();
    return Effect.gen(function* () {
      yield* open;
      expect(lines.some((line) => line.startsWith('First install:'))).toBe(
        true,
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        layer.pipe(
          Layer.provideMerge(
            Layer.merge(
              Logger.layer([captured]),
              // The plugin switches' first-install line is a debug line.
              Layer.succeed(References.MinimumLogLevel)('Debug'),
            ),
          ),
        ),
      ),
    );
  });

  it.live('names the variable a start without a key needs', () => {
    vi.stubEnv('ANTHROPIC_API_KEY', '');
    const { open, layer } = embedded();
    return Effect.gen(function* () {
      const session = yield* open;
      const refused = yield* session
        .start({
          system: 'Reply.',
          instruction: 'Hello',
          model: 'anthropic/claude-opus-5-6',
        })
        .pipe(
          Effect.as('started'),
          Effect.catchTag('LaunchRefused', ({ message }) =>
            Effect.succeed(message),
          ),
        );
      expect(refused).toContain('ANTHROPIC_API_KEY');
    }).pipe(
      Effect.scoped,
      Effect.provide(layer),
      Effect.ensuring(Effect.sync(() => vi.unstubAllEnvs())),
    );
  });

  it.live('refuses a gated run tool when its host only presents', () => {
    const { open, layer } = embedded();
    const gated = defineTool({
      name: 'publish',
      description: 'Publish the draft.',
      lane: 'barrier',
      requiresApproval: true,
      schema: Schema.Struct({}),
      execute: () => Effect.succeed(executed('published', 'Published')),
    });
    return Effect.gen(function* () {
      const session = yield* open;
      yield* session.attach({ emit: () => undefined });
      const refused = yield* session
        .start({
          system: 'Publish.',
          instruction: 'Publish the draft.',
          model: 'anthropic/claude-opus-5-6',
          runTools: [gated],
        })
        .pipe(
          Effect.as('started'),
          Effect.catch((error) => Effect.succeed(error._tag)),
        );
      expect(refused).toBe('ToolsRefused');
    }).pipe(Effect.scoped, Effect.provide(layer));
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
