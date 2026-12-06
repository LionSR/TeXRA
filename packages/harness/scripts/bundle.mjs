import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

import { harnessBundleOptions } from '../../../scripts/code-sandbox-worker.mjs';
import { sdkBundleOptions } from '../../../scripts/sdk-package-entries.mjs';
import manifest from '../package.json' with { type: 'json' };

const packageRoot = new URL('..', import.meta.url);
const quickJsWasmSpecifier = '@jitl/quickjs-wasmfile-release-sync/wasm';
const base = harnessBundleOptions();

await build({
  ...base,
  ...sdkBundleOptions(manifest),
  absWorkingDir: fileURLToPath(packageRoot),
  plugins: [
    {
      name: 'quickjs-wasm',
      setup(buildContext) {
        buildContext.onResolve(
          { filter: /^@jitl\/quickjs-wasmfile-release-sync\/wasm$/ },
          () => ({
            path: fileURLToPath(import.meta.resolve(quickJsWasmSpecifier)),
          }),
        );
      },
    },
    ...base.plugins,
  ],
  tsconfig: '../../tsconfig.json',
});
