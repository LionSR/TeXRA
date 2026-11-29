// A public entry can resolve in the checkout while its package omits the file.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it, onTestFinished } from 'vitest';
import { REPO_ROOT } from '@test/support/repoRoot';

function builtPackage(bundle: string) {
  const root = mkdtempSync(join(tmpdir(), 'texra-sdk-artifact-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'dist/types'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'entry-fixture',
      type: 'module',
      files: ['dist'],
      exports: { '.': './src/index.ts' },
      publishConfig: {
        exports: {
          '.': { types: './dist/types/index.d.ts', import: bundle },
        },
      },
    }),
  );
  writeFileSync(join(root, 'dist/index.js'), 'export {};');
  writeFileSync(join(root, 'dist/types/index.d.ts'), 'export {};');
  return root;
}

function validate(root: string) {
  return spawnSync(
    process.execPath,
    [join(REPO_ROOT, 'packages/harness/scripts/validate-artifacts.mjs'), root],
    { encoding: 'utf8' },
  );
}

it('rejects a public declaration that reaches outside the packaged dist', () => {
  const root = builtPackage('./dist/index.js');
  writeFileSync(join(root, 'outside.d.ts'), 'export interface Options {}');
  writeFileSync(
    join(root, 'dist/types/index.d.ts'),
    "export type { Options } from '../../outside.js';",
  );
  const result = validate(root);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain(
    'missing from the packaged declarations: ../../outside.js',
  );
});

it('rejects a public runtime entry whose advertised file is missing', () => {
  const result = validate(builtPackage('./dist/missing.js'));
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('./dist/missing.js');
});
