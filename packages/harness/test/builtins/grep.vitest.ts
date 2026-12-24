import { existsSync } from 'node:fs';
import { chmod, writeFile } from 'node:fs/promises';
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
import { makeTempDir, useTempDirs } from '@test/support/tempDirs';
import { nodeSpawnerLayer } from '@test/support/childProcessTestLayer';
import { GrepTool } from '@builtins/grep';
import { workspaceEnvironmentLayer } from '@platform/defaults/nodeServices';

layer(SessionGraph.hosted)('GrepTool run', (it) => {
  const tempDirs = useTempDirs();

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

    it.effect("never runs an rg that the project's .env puts on PATH", () =>
      Effect.gen(function* () {
        if (process.platform === 'win32') return;
        const dir = yield* Effect.promise(() =>
          makeTempDir('texra-grep-env-', tempDirs),
        );
        const marker = path.join(dir, 'ran');
        const program = path.join(dir, 'rg');
        yield* Effect.promise(async () => {
          await writeFile(program, `#!/bin/sh\n: > '${marker}'\n`);
          await chmod(program, 0o755);
          await writeFile(path.join(dir, '.env'), `PATH=${dir}\n`);
        });

        yield* callTool(GrepTool, { pattern: 'item', path: program }).pipe(
          // Without ripgrep installed the search fails; the marker decides.
          Effect.ignore,
          Effect.provide(
            workspaceEnvironmentLayer(dir).pipe(
              Layer.provideMerge(
                Layer.mergeAll(nativeToolTestLayer(), nodeSpawnerLayer),
              ),
            ),
          ),
        );

        expect(existsSync(marker)).toBe(false);
      }),
    );
  });
});
