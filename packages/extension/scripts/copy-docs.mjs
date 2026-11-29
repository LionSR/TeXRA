import { copyFile } from 'node:fs/promises';
import path from 'node:path';

import { packagedDocuments } from '../../../scripts/extension-package-utils.mjs';

const packageDir = path.resolve(import.meta.dirname, '..');
for (const source of packagedDocuments.values()) {
  const sourcePath = path.resolve(packageDir, source);
  const destination = path.join(packageDir, path.basename(sourcePath));
  if (sourcePath !== destination) await copyFile(sourcePath, destination);
}
