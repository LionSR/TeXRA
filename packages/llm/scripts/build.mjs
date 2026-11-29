// The publishable build of `@texra-ai/llm`. In the workspace the package's
// `exports` are its TypeScript sources; `publishConfig.exports` swaps them
// for what this writes to dist/ when the package is packed: one ESM bundle
// per entry (each protocol a chunk that `bindModel`'s literal `import()`
// loads on demand), every bare dependency left external except OpenAI's,
// and the declarations the entries reach. A protocol module's own
// declarations name its provider SDK, so they are not published, and the
// bundled OpenAI is a devDependency. The harness's artifact validator prunes
// and checks the result as it does its own.
import { spawnSync } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { sdkBundleEntries } from '../../../scripts/sdk-package-entries.mjs';
import manifest from '../package.json' with { type: 'json' };

const packageRoot = join(import.meta.dirname, '..');

/** Run one Node entry point in the package root; a failed step ends the build. */
const runNode = (args) => {
  const { status } = spawnSync(process.execPath, args, {
    cwd: packageRoot,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
};

await rm(join(packageRoot, 'dist'), { force: true, recursive: true });
await build({
  absWorkingDir: packageRoot,
  bundle: true,
  entryPoints: sdkBundleEntries(manifest),
  format: 'esm',
  logLevel: 'info',
  outdir: 'dist',
  packages: 'external',
  platform: 'neutral',
  plugins: [
    {
      // The package carries the OpenAI runtime it was built and tested
      // with, so a consumer installs no `openai` of its own (NOTICE.txt
      // lists it).
      name: 'bundle-openai',
      setup(buildContext) {
        buildContext.onResolve({ filter: /^openai(?:\/|$)/ }, ({ path }) => ({
          path: fileURLToPath(import.meta.resolve(path)),
          external: false,
        }));
      },
    },
  ],
  sourcemap: false,
  splitting: true,
  target: 'es2022',
});
// The `tsc` bin's JavaScript entry, so Windows needs no shell.
const typescript = dirname(
  createRequire(import.meta.url).resolve('@typescript/native/package.json'),
);
runNode([
  join(typescript, 'bin', 'tsc'),
  '-p',
  'tsconfig.json',
  '--noEmit',
  'false',
  '--declaration',
  '--emitDeclarationOnly',
  '--rootDir',
  'src',
  '--outDir',
  'dist/types',
]);
runNode(['../harness/scripts/validate-artifacts.mjs', packageRoot]);
