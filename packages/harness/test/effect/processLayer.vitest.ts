/**
 * The embedder's composition, `Sessions.layer` (`processLayer.ts`), over a
 * real `nodePlatform` in a temporary directory.
 *
 * Failure modes:
 * - the harness replaces the embedder's Effect loggers with its own console
 *   sink, so its log lines reach the process's stdout and never the logger
 *   layer the embedder's program provides;
 * - a start with no key for its model fails as an unexplained `RunFailure`,
 *   or does not say which variable to set.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from '@effect/vitest';
import { Effect, Layer, Logger, References } from 'effect';
import { describe, expect, vi } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { HARNESS_APP } from '@test/support/FakePlatform';

const embedded = () => {
  const dir = mkdtempSync(join(tmpdir(), 'texra-embedder-'));
  const platform = nodePlatform({
    storageDir: join(dir, 'storage'),
    workspaceDir: dir,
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
});
