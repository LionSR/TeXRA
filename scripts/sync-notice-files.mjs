import console from 'node:console';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

// Code-generate the legal files each package ships from the root copies, the
// single hand-edited sources. Each artifact must carry its own (the VSIX,
// the Electron installers and each npm package are distributed separately,
// and the obligations attach to each), so the duplication is required; what
// is NOT required is maintaining the copies by hand and hoping they agree.
// The licence is every package's. The NOTICE is the attribution of what the
// app bundles, so it goes to the three app hosts: the two library packages
// (packages/harness, packages/llm) bundle different third-party code and each
// hand-edits its own NOTICE.txt.
// In `--check` mode this is the CI diff gate, failing when a copy has drifted
// out of sync with its root file.

const rootDir = path.resolve(import.meta.dirname, '..');

/** Each root file and the packages whose artifact carries a copy of it. */
const COPIES = {
  LICENSE: ['cli', 'desktop', 'extension', 'harness', 'llm'],
  NOTICE: ['cli', 'desktop', 'extension'],
};

const {
  values: { check },
} = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: { check: { type: 'boolean' } },
});

const normalizeLineEndings = (text) => text.replaceAll('\r\n', '\n');

const outOfSync = [];

for (const [source, packages] of Object.entries(COPIES)) {
  const sourceText = await readFile(path.join(rootDir, source), 'utf8');
  for (const name of packages) {
    const relativePath = `packages/${name}/${source}.txt`;
    const targetPath = path.join(rootDir, relativePath);
    if (!check) {
      await writeFile(targetPath, sourceText);
      console.log(`Synced ${relativePath} from ${source}`);
      continue;
    }
    const currentText = await readFile(targetPath, 'utf8').catch(
      () => undefined,
    );
    if (
      currentText === undefined ||
      normalizeLineEndings(currentText) !== normalizeLineEndings(sourceText)
    )
      outOfSync.push(`${relativePath} is out of sync with the root ${source}.`);
  }
}

if (check) {
  if (outOfSync.length > 0) {
    throw new Error([...outOfSync, 'Run npm run sync:notice.'].join('\n'));
  }
  console.log('Every package LICENSE.txt and NOTICE.txt is in sync.');
}
