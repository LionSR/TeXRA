import { spawnSync } from 'node:child_process';
import path from 'node:path';

/**
 * Run `script`, one of this package's build scripts (`build-bundle.mjs`,
 * `copy-resources.mjs`), with `env` over this process's environment, its
 * output streamed; throws when it fails.
 */
export function runCliBuild(script, env = {}) {
  const result = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, script)],
    {
      cwd: path.dirname(import.meta.dirname),
      env: { ...process.env, ...env },
      stdio: 'inherit',
    },
  );
  if (result.status !== 0) throw new Error(`scripts/${script} failed`);
}
