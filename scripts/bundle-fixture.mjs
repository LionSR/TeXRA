import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

import { harnessBundleOptions } from './code-sandbox-worker.mjs';
import { esmCjsGlobalsBanner } from './esm-cjs-globals-banner.mjs';

const root = join(import.meta.dirname, '..');

let fixture;

/** The production database modules shared by desktop smoke tests and CLI
 *  validation. Bundle once per process to resolve the source tree's aliases. */
export function loadDatabaseFixture() {
  fixture ??= buildDatabaseFixture();
  return fixture;
}

async function buildDatabaseFixture() {
  const directory = mkdtempSync(join(tmpdir(), 'texra-fixture-'));
  process.once('exit', () =>
    rmSync(directory, { recursive: true, force: true }),
  );
  // The desktop Playwright configuration externalises the bundle by name.
  const outfile = join(directory, 'session-database-fixture.mjs');
  await build({
    // A fixture bundles the harness's sources, so it is built as every
    // other bundle of them is.
    ...harnessBundleOptions(),
    entryPoints: [join(root, 'scripts', 'fixtures', 'sessionDatabase.ts')],
    outfile,
    platform: 'node',
    format: 'esm',
    target: 'node22.16',
    tsconfig: join(root, 'tsconfig.json'),
    logLevel: 'warning',
    // macOS's native file watcher, an optional dependency of a watcher the
    // session database bundle reaches; a `.node` binary cannot be bundled.
    external: ['fsevents'],
    banner: { js: esmCjsGlobalsBanner },
  });
  return import(pathToFileURL(outfile).href);
}
