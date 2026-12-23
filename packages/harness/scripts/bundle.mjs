import { copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

import { harnessBundleOptions } from '../../../scripts/code-sandbox-worker.mjs';
import { sdkBundleOptions } from '../../../scripts/sdk-package-entries.mjs';
import manifest from '../package.json' with { type: 'json' };

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const base = harnessBundleOptions();

// QuickJS and its bindings go into the package (`NOTICE.txt` credits them),
// not to the consumer as dependencies: every specifier they are imported by,
// with the file it names. Only a Worker loads the bindings from a bundle here,
// so their loader is the one that asks nothing of Node; the worker thread's
// are in its own source text.
const VARIANT = '@jitl/quickjs-wasmfile-release-sync';
const core = fileURLToPath(import.meta.resolve('quickjs-emscripten-core'));
const variant = fileURLToPath(import.meta.resolve(VARIANT));
const wasm = fileURLToPath(import.meta.resolve(`${VARIANT}/wasm`));
const quickJsFiles = {
  'quickjs-emscripten-core': core,
  '@jitl/quickjs-ffi-types': createRequire(core).resolve(
    '@jitl/quickjs-ffi-types',
  ),
  [VARIANT]: variant,
  [`${VARIANT}/emscripten-module`]: path.join(
    path.dirname(variant),
    'emscripten-module.browser.mjs',
  ),
  [`${VARIANT}/wasm`]: wasm,
};

await build({
  ...base,
  ...sdkBundleOptions(manifest),
  absWorkingDir: packageRoot,
  plugins: [
    {
      name: 'quickjs',
      setup(buildContext) {
        buildContext.onResolve(
          { filter: /^(?:quickjs-emscripten-core|@jitl\/)/ },
          ({ path: specifier }) => {
            const file = quickJsFiles[specifier];
            return file === undefined
              ? { errors: [{ text: `No file is named for ${specifier}.` }] }
              : { path: file };
          },
        );
        // A Worker compiles WebAssembly only from a file of its deployment.
        buildContext.onResolve({ filter: /^virtual:quickjs-module$/ }, () => ({
          path: './quickjs.wasm',
          external: true,
        }));
      },
    },
    ...base.plugins,
  ],
  tsconfig: '../../tsconfig.json',
});
await copyFile(wasm, path.join(packageRoot, 'dist/quickjs.wasm'));
