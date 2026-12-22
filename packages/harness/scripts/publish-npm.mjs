// Publishes `@texra-ai/llm` and `@texra-ai/worldline` to npm at their shared
// version, llm first: the harness names the llm version as its peer floor.
//
//   node packages/harness/scripts/publish-npm.mjs [--dry-run]
//
// The version names the dist-tag: `latest` for X.Y.Z, `preview` for
// X.Y.Z-preview.N. Release CI runs it on an `sdk-vX.Y.Z` release over npm
// Trusted Publishing.
// The tarballs it publishes are the ones it first installs in a fresh
// consumer and runs the example on (`example-packed.mjs`). A version already
// on npm is skipped, so a failed run can be run again.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import {
  parseVersion,
  releaseChannel,
} from '../../../scripts/release-version.mjs';
import { packSdk } from './pack-sdk.mjs';

const { values } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
  },
});
const dryRun = values['dry-run'];

const packagesRoot = join(import.meta.dirname, '..', '..');
// In publish order.
const packages = ['llm', 'harness'].map((dir) => {
  const manifest = JSON.parse(
    readFileSync(join(packagesRoot, dir, 'package.json'), 'utf8'),
  );
  return { dir, name: manifest.name, version: manifest.version };
});
const versions = new Set(packages.map((pkg) => pkg.version));
if (versions.size !== 1) {
  console.error(
    `The SDK packages share one version: ${packages.map((pkg) => `${pkg.name}@${pkg.version}`).join(', ')}.`,
  );
  process.exit(1);
}
const version = parseVersion(packages[0].version);
if (version == null) {
  console.error(
    `Version '${packages[0].version}' is neither X.Y.Z nor X.Y.Z-preview.N; nothing publishes it.`,
  );
  process.exit(1);
}
const distTag = releaseChannel(version).npmTag;

/** Run a command; a failure ends the publish. */
const run = (command, args) => {
  const { status } = spawnSync(command, args, { stdio: 'inherit' });
  if (status !== 0) {
    console.error(`Failed: ${command} ${args.join(' ')}`);
    process.exit(status ?? 1);
  }
};

/** Whether this exact version is on npm; a 404 is "no", any other failure ends the publish. */
const isPublished = ({ name, version }) => {
  const result = spawnSync('npm', ['view', `${name}@${version}`, 'version'], {
    encoding: 'utf8',
  });
  if (result.status === 0) return result.stdout.trim() === version;
  if (/E404|404 Not Found/.test(result.stderr)) return false;
  console.error(`Failed to query ${name}@${version}:\n${result.stderr}`);
  process.exit(1);
};

const outDir = mkdtempSync(join(tmpdir(), 'texra-sdk-publish-'));
try {
  // Both are packed and tested before either is published, so a failure
  // publishes nothing.
  packSdk(outDir);
  run(process.execPath, [
    join(import.meta.dirname, 'example-packed.mjs'),
    outDir,
  ]);

  console.log(
    `\nPublishing the SDK at ${packages[0].version} under dist-tag ${distTag}${dryRun ? ' (dry run)' : ''}.`,
  );
  for (const pkg of packages) {
    if (isPublished(pkg)) {
      console.log(`${pkg.name}@${pkg.version} is already on npm; skipped.`);
      continue;
    }
    // The dist-tag is always explicit: npm's default is `latest`, where a
    // preview must never land. Publishing a tarball runs no package script.
    const args = [
      'publish',
      join(outDir, `${pkg.dir}.tgz`),
      '--access',
      'public',
      '--tag',
      distTag,
    ];
    if (dryRun) args.push('--dry-run');
    run('npm', args);
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
