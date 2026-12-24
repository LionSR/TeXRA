// Checks what the built VSIX ships:
//
//   node scripts/verify-vsix-contents.mjs
//
// `.vscodeignore` decides what goes in, and neither a missing webview page nor
// megabytes of unused workers fails the build. Prints the file as the step
// output `path`, which the release workflow publishes.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(
  readFileSync(path.join(root, 'packages/extension/package.json'), 'utf8'),
);
const vsix = `releases/texra-${version}.vsix`;

// Files, or directories that must hold something. vsce lowercases the names of
// the readme and the changelog.
const REQUIRED = [
  'package.json',
  'LICENSE.txt',
  'NOTICE.txt',
  'readme.md',
  'changelog.md',
  'dist/extension.mjs',
  'dist/chunks',
  'dist/progressView/bundle.js',
  'dist/settingsView/bundle.js',
  'serve/texra-serve.mjs',
  'resources/logo-128x128.svg',
  'resources/logo-512x512.png',
  'resources/plugins',
  'resources/traceViewer/index.html',
  'src/common/styles/common.css',
  'src/progressView/index.html',
  'src/settingsView/index.html',
];

const entries = execFileSync('unzip', ['-Z1', vsix], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
}).split('\n');

const problems = REQUIRED.filter(
  (required) =>
    !entries.some(
      (entry) =>
        entry === `extension/${required}` ||
        entry.startsWith(`extension/${required}/`),
    ),
).map((required) => `missing: ${required}`);

// Only the desktop app uses Monaco, but Vite writes out every worker a webview
// module graph mentions, used or not, about 12 MB of them.
for (const entry of entries) {
  if (/\/(?:editor|json|css|html|ts|editorWeb)\.?worker[^/]*\.js$/i.test(entry))
    problems.push(`Monaco worker, from a webview importing monaco: ${entry}`);
}

if (problems.length > 0) {
  console.error(`${vsix}\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`${vsix} ships what it should`);
if (process.env.GITHUB_OUTPUT)
  appendFileSync(process.env.GITHUB_OUTPUT, `path=${vsix}\n`);
