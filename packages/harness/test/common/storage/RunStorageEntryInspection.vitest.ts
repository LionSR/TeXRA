import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import { Effect } from 'effect';
import { expect, it } from 'vitest';

import { RunIdSchema } from '@texra-ai/worldline/schemas';
import { runEntryUnder } from '@common/storage/storageLayout';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { makeTempDir, useTempDirs } from '@test/support/tempDirs';

const tempDirs = useTempDirs();

it('rejects a regular file reached through an ancestor symlink', async () => {
  const runId = RunIdSchema.make('abcdef123456');
  const storageRoot = await makeTempDir('texra-run-entry-', tempDirs);
  const outside = await makeTempDir('texra-run-entry-', tempDirs);
  await fs.writeFile(path.join(outside, 'result.tex'), 'outside');
  const round = path.join(storageRoot, 'executions', runId, 'r1');
  await fs.mkdir(round, { recursive: true });
  // A junction needs no privilege on Windows.
  await fs.symlink(outside, path.join(round, 'link'), 'junction');

  await expect(
    Effect.runPromise(
      runEntryUnder(storageRoot, runId, 'r1/link/result.tex').pipe(
        Effect.provide(nodePlatformLayer),
      ),
    ),
  ).resolves.toEqual({ kind: 'symlink' });
});
