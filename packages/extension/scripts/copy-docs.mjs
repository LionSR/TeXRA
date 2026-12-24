import { copyFile } from 'node:fs/promises';
import path from 'node:path';

const packageDir = path.resolve(import.meta.dirname, '..');
await copyFile(
  path.resolve(packageDir, '../../CHANGELOG.md'),
  path.join(packageDir, 'CHANGELOG.md'),
);
