import { existsSync } from 'node:fs';
import { chmod, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { layer } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { expect } from 'vitest';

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
