import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { runNode, runTsc } from '../../../scripts/sdk-package-entries.mjs';

const packageRoot = join(import.meta.dirname, '..');

const runNodeScript = (script) => runNode(packageRoot, [`scripts/${script}`]);

rmSync(join(packageRoot, 'dist'), { force: true, recursive: true });
runNodeScript('bundle.mjs');
// The package's sources are TypeScript the repository type-checks as one
// program, so the manifest declares no module type; the built output is
// ESM, and this scope marker says so to Node and to TypeScript for every
// file under dist/ (the bundles and their declarations).
writeFileSync(
  join(packageRoot, 'dist', 'package.json'),
  `${JSON.stringify({ type: 'module' }, null, 2)}\n`,
);
runTsc(packageRoot, ['-p', '../../tsconfig.build.json']);
runNodeScript('rewrite-declaration-aliases.mjs');
runNodeScript('validate-artifacts.mjs');
