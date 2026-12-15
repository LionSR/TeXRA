/**
 * The CLI as the specs that share state with it drive it: a bundle of this
 * tree, and one command of it against a scratch home.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, symlinkSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { runCliBuild } from '../../../cli/scripts/runCliBuild.mjs';
import { testLaunchEnv } from '../../../../scripts/isolated-home.mjs';

const EXTENSION_RESOURCES = resolve(
  import.meta.dirname,
  '../../../extension/resources',
);

/** A CLI bundle of this tree at `outfile`. The bundle finds its resources
 *  beside its bin directory. */
export function buildCli(outfile: string): void {
  runCliBuild('build-bundle.mjs', { TEXRA_CLI_BUNDLE_OUTFILE: outfile });
  const resources = join(dirname(outfile), '..', 'resources');
  if (!existsSync(resources))
    symlinkSync(EXTENSION_RESOURCES, resources, 'junction');
}

/** `texra <args>` of `binary` with `home` as its home; its stdout. */
export function cli(
  binary: string,
  home: string,
  args: readonly string[],
): string {
  const result = spawnSync(process.execPath, [binary, ...args], {
    env: { ...process.env, ...testLaunchEnv(home), CI: '1' },
    encoding: 'utf8',
  });
  if (result.status !== 0)
    throw new Error(
      `texra ${args.join(' ')} exited ${result.status}:\n${result.stderr}`,
    );
  return result.stdout;
}
