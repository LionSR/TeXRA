import fs from 'node:fs';
import path from 'node:path';

import {
  assert,
  extensionManifestSnapshot,
  packagedDocuments,
  readJson,
  REQUIRED_PACKAGED_PATHS,
  reportCheckFailures,
} from './extension-package-utils.mjs';
import { walkFiles } from './walkFiles.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const packagePath = path.join(rootDir, 'packages', 'extension', 'package.json');
const packageDir = path.dirname(packagePath);
const vscodeIgnorePath = path.join(packageDir, '.vscodeignore');

const REQUIRED_VSCODEIGNORE_LINES = [
  'src/**',
  '!src/common/styles/*.css',
  '!src/progressView/*.html',
  '!src/settingsView/*.html',
];

function collectStringValues(value, results = []) {
  if (typeof value === 'string') {
    results.push(value);
    return results;
  }

  if (Array.isArray(value)) {
    for (const child of value) collectStringValues(child, results);
    return results;
  }

  if (value && typeof value === 'object') {
    for (const child of Object.values(value))
      collectStringValues(child, results);
  }

  return results;
}

function manifestAssetReferences(packageJson) {
  const manifest = extensionManifestSnapshot(packageJson);
  return [
    ...new Set(
      collectStringValues(manifest).filter(
        (value) =>
          value.startsWith('resources/') || value.startsWith('./resources/'),
      ),
    ),
  ].sort();
}

function relativeExists(relativePath) {
  return fs.existsSync(path.join(packageDir, relativePath));
}

function verifyAssets(packageJson, failures) {
  for (const assetPath of manifestAssetReferences(packageJson)) {
    assert(
      relativeExists(assetPath),
      `Manifest asset is missing: ${assetPath}`,
      failures,
    );
  }

  for (const packagedPath of REQUIRED_PACKAGED_PATHS) {
    const sourcePath = packagedDocuments.get(packagedPath) ?? packagedPath;
    const absolutePath = path.join(packageDir, sourcePath);
    const exists = fs.existsSync(absolutePath);
    assert(
      exists,
      `Required extension package path is missing: ${sourcePath}`,
      failures,
    );
    if (exists && fs.statSync(absolutePath).isDirectory()) {
      assert(
        walkFiles(absolutePath).length > 0,
        `Required extension package directory is empty: ${sourcePath}`,
        failures,
      );
    }
  }
}

function verifyVscodeIgnore(failures) {
  if (!fs.existsSync(vscodeIgnorePath)) {
    failures.push(`Missing ${path.relative(rootDir, vscodeIgnorePath)}.`);
    return;
  }

  const lines = fs
    .readFileSync(vscodeIgnorePath, 'utf8')
    .split(/\r?\n/)
    .map((line) => line.trim());

  for (const line of REQUIRED_VSCODEIGNORE_LINES) {
    assert(
      lines.includes(line),
      `.vscodeignore must include ${line} so the VSIX ships the webview entry points and no TypeScript sources.`,
      failures,
    );
  }
}

const packageJson = readJson(packagePath);
const failures = [];
verifyAssets(packageJson, failures);
verifyVscodeIgnore(failures);

reportCheckFailures('Extension package invariant check', failures);

console.log('Extension package invariants hold');
