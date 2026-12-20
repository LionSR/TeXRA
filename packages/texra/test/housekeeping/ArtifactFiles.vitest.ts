import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe, expect } from 'vitest';

import { auxFilesOf } from '@texra/housekeeping/artifactFiles';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { withTempDirEffect } from '@test/support/tempDirs';

describe('auxFilesOf', () => {
  // A folder whose name only contains "build" is not the build folder: its
  // own `build/` holds the artifacts.
  it.live('searches the build directory of a folder named like one', () =>
    withTempDirEffect('texra-artifact-files-', (workspace) =>
      Effect.gen(function* () {
        yield* Effect.promise(async () => {
          await mkdir(path.join(workspace, 'rebuild', 'build'), {
            recursive: true,
          });
          await writeFile(
            path.join(workspace, 'rebuild', 'build', 'paper.aux'),
            '',
          );
        });

        const found = yield* auxFilesOf([
          path.join(workspace, 'rebuild', 'paper.tex'),
        ]).pipe(Effect.provide(nodePlatformLayer));

        expect([...found]).toEqual([
          path.join(workspace, 'rebuild', 'build', 'paper.aux'),
        ]);
      }),
    ),
  );
});
