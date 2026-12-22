// Packs `@texra-ai/llm` and `@texra-ai/worldline` as they are published.
// pnpm packs: only it applies `publishConfig.exports` and resolves the
// `workspace:` and `catalog:` specifiers. Each pack runs its package's
// `prepack`, which builds what it publishes; the API reference both ship is
// written first.
import { execFileSync } from 'node:child_process';
import { readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';

const packageRoot = join(import.meta.dirname, '..');

/** Pack both into `directory` as `llm.tgz` and `harness.tgz`; a pack that
 *  fails, or leaves a specifier unresolved, throws. */
export function packSdk(directory) {
  execFileSync(
    process.execPath,
    [join(packageRoot, '../../scripts/api-reference.mjs')],
    { stdio: 'inherit' },
  );
  for (const [name, file] of [
    ['@texra-ai/llm', 'llm.tgz'],
    ['@texra-ai/worldline', 'harness.tgz'],
  ]) {
    execFileSync(
      'corepack',
      ['pnpm', '--filter', name, 'pack', '--pack-destination', directory],
      {
        cwd: packageRoot,
        stdio: 'inherit',
        shell: process.platform === 'win32',
      },
    );
    const packed = readdirSync(directory).find((entry) =>
      entry.startsWith(`${name.slice(1).replace('/', '-')}-`),
    );
    const tarball = join(directory, file);
    renameSync(join(directory, packed), tarball);
    const manifest = execFileSync(
      'tar',
      ['-xOzf', tarball, 'package/package.json'],
      { encoding: 'utf8' },
    );
    const unresolved = manifest.match(/"(workspace|catalog):[^"]*"/);
    if (unresolved !== null)
      throw new Error(`${name}: package.json still names ${unresolved[0]}.`);
  }
}
