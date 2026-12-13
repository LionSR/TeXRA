import * as path from 'node:path';

import { layer } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { expect } from 'vitest';

import { outputOf } from '@test/support/toolResultFields';
import { scriptedSpawnerLayer } from '@test/support/childProcessTestLayer';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { GrepTool } from '@tools/grep';

layer(SessionGraph.hosted)('GrepTool run', (it) => {
  it.layer(FakeHost.layer({ workspaceRoot: process.cwd() }), {
    buildPerTest: true,
  })((it) => {
    it.effect(
      'preserves total-count and offset/head_limit pagination semantics',
      () =>
        Effect.gen(function* () {
          const result = yield* callTool(GrepTool, {
            pattern: 'item',
            output_mode: 'content',
            offset: 1,
            head_limit: 2,
          });

          expect(outputOf(result)).toBe(
            'two\nthree\n\n[Showing 2 of 4 matching lines. Use offset=3 to see more.]',
          );
        }).pipe(
          Effect.provide(
            Layer.merge(
              nativeToolTestLayer(),
              // ripgrep's output, read through `executeCommand`'s pipes.
              scriptedSpawnerLayer(() => ({
                stdout: 'one\n\ntwo\nthree\nfour\n',
              })).layer,
            ),
          ),
        ),
    );

    // ripgrep reads an `--ignore-file`'s rules against its own working
    // directory, and the workspace's are written against its root.
    it.effect(
      'runs ripgrep from the workspace root for a call working in a subdirectory',
      () => {
        const rg = scriptedSpawnerLayer(() => ({ stdout: 'one\n' }));
        return Effect.gen(function* () {
          yield* callTool(GrepTool, { pattern: 'item' });

          const [command] = rg.calls;
          expect(command?.args).toContain('--ignore-file');
          expect(command?.options.cwd).toBe(process.cwd());
        }).pipe(
          Effect.provide(
            Layer.merge(
              nativeToolTestLayer({
                workingDirectory: path.join(process.cwd(), 'packages'),
              }),
              rg.layer,
            ),
          ),
        );
      },
    );
  });
});
