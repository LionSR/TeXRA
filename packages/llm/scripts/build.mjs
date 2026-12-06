// The publishable build of `@texra-ai/llm`. In the workspace the package's
// `exports` are its TypeScript sources; `publishConfig.exports` swaps them
// for what this writes to dist/ when the package is packed: one ESM bundle
// per entry (each protocol a chunk that `bindModel`'s literal `import()`
// loads on demand), every bare dependency left external except OpenAI's,
// and the declarations the entries reach. A protocol module's own
// declarations name its provider SDK, so they are not published, and the
// bundled OpenAI is a devDependency. The harness's artifact validator prunes
// and checks the result as it does its own.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import {
  runNode,
  runTsc,
  sdkBundleOptions,
} from '../../../scripts/sdk-package-entries.mjs';
import manifest from '../package.json' with { type: 'json' };

const packageRoot = join(import.meta.dirname, '..');

await rm(join(packageRoot, 'dist'), { force: true, recursive: true });
await build({
  ...sdkBundleOptions(manifest),
  absWorkingDir: packageRoot,
  bundle: true,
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
});
runTsc(packageRoot, [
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
runNode(packageRoot, [
  '../harness/scripts/validate-artifacts.mjs',
  packageRoot,
]);
