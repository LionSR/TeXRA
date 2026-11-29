// The packed SDK includes dist. A type present beside it in the checkout
// can resolve locally while the installed package cannot load that type.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';
import { REPO_ROOT } from '@test/support/repoRoot';

it('rejects a public declaration that reaches outside the packaged dist', ({
  onTestFinished,
}) => {
  const root = mkdtempSync(join(tmpdir(), 'texra-sdk-artifact-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'dist'));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      type: 'module',
      files: ['dist'],
      publishConfig: {
        exports: {
          '.': { types: './dist/index.d.ts', import: './dist/index.js' },
        },
      },
    }),
  );
  writeFileSync(join(root, 'dist/index.js'), 'export {};');
  writeFileSync(join(root, 'outside.d.ts'), 'export interface Options {}');
  writeFileSync(
    join(root, 'dist/index.d.ts'),
    "export type { Options } from '../outside.js';",
  );

  const result = spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'packages/harness/scripts/validate-artifacts.mjs'), root],
    { encoding: 'utf8' },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    'missing from the packaged declarations: ../outside.js',
  );
});
