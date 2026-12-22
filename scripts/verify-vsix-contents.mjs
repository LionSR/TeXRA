import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual } from 'node:util';

import {
  assert,
  collectRelativeFiles,
  extensionManifestSnapshot,
  packagedDocuments,
  readJson,
  REQUIRED_PACKAGED_PATHS,
  reportCheckFailures,
  requiredMonacoWorkers,
} from './extension-package-utils.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const extensionDir = path.join(rootDir, 'packages', 'extension');
const sourceManifestPath = path.join(extensionDir, 'package.json');

function defaultVsixPath() {
  const packageJson = readJson(sourceManifestPath);
  return path.join(rootDir, 'releases', `texra-${packageJson.version}.vsix`);
}

function unzip(args, options = {}) {
  return execFileSync('unzip', args, {
    cwd: rootDir,
    encoding: options.encoding ?? 'utf8',
    maxBuffer: 200 * 1024 * 1024,
  });
}

function listVsixEntries(vsixPath) {
  return new Set(unzip(['-Z1', vsixPath]).split(/\r?\n/).filter(Boolean));
}

function readVsixEntry(vsixPath, entryPath) {
  return unzip(['-p', vsixPath, entryPath], { encoding: 'buffer' });
}

function assertEntryExists(entries, entryPath, failures) {
  assert(entries.has(entryPath), `VSIX is missing ${entryPath}`, failures);
}

function verifyManifest(vsixPath, failures) {
  const manifestBytes = readVsixEntry(vsixPath, 'extension/package.json');
  const shipped = extensionManifestSnapshot(
    JSON.parse(manifestBytes.toString('utf8')),
  );
  const source = extensionManifestSnapshot(readJson(sourceManifestPath));
  assert(
    isDeepStrictEqual(shipped, source),
    'VSIX extension/package.json does not match packages/extension/package.json.',
    failures,
  );
}

function verifyRequiredPaths(entries, failures) {
  const entryList = [...entries];
  for (const packagedPath of REQUIRED_PACKAGED_PATHS) {
    const entryPrefix = `extension/${packagedPath}`;
    const exists =
      entries.has(entryPrefix) ||
      entryList.some((entry) => entry.startsWith(`${entryPrefix}/`));
    assert(
      exists,
      `VSIX is missing required packaged path ${packagedPath}`,
      failures,
    );
  }
}

function verifyResourceHashes(vsixPath, entries, failures) {
  const resourcesDir = path.join(extensionDir, 'resources');
  const sourceFiles = collectRelativeFiles(resourcesDir);
  const sourceFileSet = new Set(sourceFiles);

  for (const sourceFile of sourceFiles) {
    const entryPath = `extension/resources/${sourceFile}`;
    assertEntryExists(entries, entryPath, failures);
    if (!entries.has(entryPath)) continue;

    const sourcePath = path.join(resourcesDir, sourceFile);
    assert(
      fs.readFileSync(sourcePath).equals(readVsixEntry(vsixPath, entryPath)),
      `VSIX resource content mismatch for resources/${sourceFile}`,
      failures,
    );
  }

  for (const entry of entries) {
    if (!entry.startsWith('extension/resources/')) continue;
    const sourceFile = entry.slice('extension/resources/'.length);
    assert(
      sourceFileSet.has(sourceFile),
      `VSIX contains resource without source counterpart: resources/${sourceFile}`,
      failures,
    );
  }
}

function verifyDistEntrypoints(entries, failures) {
  for (const entryPath of [
    'extension/dist/extension.js',
    'extension/dist/progressView/bundle.js',
    'extension/dist/settingsView/bundle.js',
  ]) {
    assertEntryExists(entries, entryPath, failures);
  }
}

// The extension host renders diffs through VS Code's own `vscode.diff` and
// contains no Monaco code — Monaco belongs to the desktop renderer alone. But
// Vite emits a worker bundle for every `import('...?worker')` expression it
// sees in the module graph, at transform time, *before* tree-shaking: one
// webview module importing anything out of `@ui/monaco/monacoLoader` wrote
// ~12MB of unreachable Monaco language workers into the VSIX once already, with
// nothing failing. Pin it — the workers are never referenced by shipped code,
// so their presence is always a bundling accident.
// Matched by worker stem rather than by "anything named *.worker-*" so a
// legitimate non-Monaco Vite worker in some future webview does not trip this.
// requiredMonacoWorkers is the same list the desktop package checks are built
// from, where these files are required rather than forbidden.
const MONACO_WORKER_ENTRY = new RegExp(
  `/(?:${[...requiredMonacoWorkers, 'editorWebWorkerMain']
    .map((stem) => stem.replaceAll('.', '\\.'))
    .join('|')})(?:-[A-Za-z0-9_-]+)?\\.js$`,
);

function verifyNoMonacoWorkers(entries, failures) {
  const workers = [...entries].filter((entry) =>
    MONACO_WORKER_ENTRY.test(entry),
  );
  assert(
    workers.length === 0,
    `VSIX contains Monaco worker bundles that no shipped code loads: ${workers.join(', ')}. ` +
      'Something in a webview graph now imports @ui/monaco/monacoLoader — ' +
      'import @ui/highlighting/languageForPath instead if you only need a language id.',
    failures,
  );
}

function verifyPackagedDocs(vsixPath, entries, failures) {
  const manifest = readJson(sourceManifestPath);
  const repositoryUrl = String(manifest.repository?.url ?? '').replace(
    /\.git$/,
    '',
  );

  for (const [packagedName, source] of packagedDocuments) {
    const sourcePath = path.resolve(extensionDir, source);
    const entryPath = `extension/${packagedName}`;
    assertEntryExists(entries, entryPath, failures);
    if (!entries.has(entryPath)) continue;

    const expected = normalizePackagedMarkdown(
      fs.readFileSync(sourcePath, 'utf8'),
      repositoryUrl,
    );
    const actual = readVsixEntry(vsixPath, entryPath).toString('utf8');
    assert(
      expected === actual,
      `VSIX ${packagedName} does not match ${path.relative(rootDir, sourcePath)}`,
      failures,
    );
  }
}

function normalizePackagedMarkdown(markdown, repositoryUrl) {
  return markdown.replaceAll(
    /\]\((?![a-z][a-z+.-]*:|#|mailto:)([^)]+)\)/gi,
    (_match, target) => `](${repositoryUrl}/blob/HEAD/${target})`,
  );
}

const vsixPath = path.resolve(process.argv[2] ?? defaultVsixPath());
if (!fs.existsSync(vsixPath)) {
  console.error(
    `Missing VSIX artifact at ${path.relative(rootDir, vsixPath)}. Run npm run build:fast first.`,
  );
  process.exit(1);
}

const entries = listVsixEntries(vsixPath);
const failures = [];

verifyManifest(vsixPath, failures);
verifyRequiredPaths(entries, failures);
verifyResourceHashes(vsixPath, entries, failures);
verifyDistEntrypoints(entries, failures);
verifyNoMonacoWorkers(entries, failures);
verifyPackagedDocs(vsixPath, entries, failures);

reportCheckFailures('VSIX content check', failures);

const checked = path.relative(rootDir, vsixPath);
console.log(`VSIX content check passed for ${checked}`);
// The release workflow publishes the file this checked.
if (process.env.GITHUB_OUTPUT)
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `path=${checked}\n`);
