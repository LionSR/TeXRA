// Electron main bundle. `--watch` is the dev loop (scripts/dev.mjs): it
// rebuilds on edits under src/main/ and repo-root src/ and leaves the outdir
// in place, since Electron may be holding those files open. The main process
// cannot hot-reload, so each rebuild prints a line saying to restart Electron.
import * as esbuild from 'esbuild';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';

import { harnessBundleOptions } from '../../scripts/code-sandbox-worker.mjs';
import { esmCjsGlobalsBanner } from '../../scripts/esm-cjs-globals-banner.mjs';

const packageDir = import.meta.dirname;
const outdir = resolve(packageDir, 'dist/main');
const watch = process.argv.includes('--watch');

/**
 * The provider SDKs are large and only a model call needs them, so the app
 * must not load one before its window opens. Follows the static imports of the
 * two modules startup runs: bootstrap.ts and the index.ts it imports.
 */
function assertNoProviderSdkAtStartup({ outputs }) {
  const startup = Object.keys(outputs).filter((file) =>
    /^src\/main\/(?:bootstrap|index)\.ts$/.test(outputs[file].entryPoint),
  );
  if (startup.length !== 2) throw new Error('The startup modules moved.');
  const loaded = new Set(startup);
  for (const file of loaded) {
    for (const { path, kind, external } of outputs[file].imports) {
      if (kind === 'import-statement' && !external) loaded.add(path);
    }
  }
  const sdks = [...loaded]
    .flatMap((file) => Object.keys(outputs[file].inputs))
    .filter((input) =>
      /node_modules\/(?:openai|@anthropic-ai\/sdk|@google\/genai|google-auth-library)\//.test(
        input,
      ),
    );
  if (sdks.length > 0) {
    throw new Error(`Startup loads a provider SDK:\n${sdks.join('\n')}`);
  }
}

/** Reports each watch rebuild so the operator knows to restart Electron. */
const reportRebuild = {
  name: 'report-rebuild',
  setup(build) {
    let first = true;
    build.onEnd((result) => {
      const stamp = new Date().toTimeString().slice(0, 8);
      if (result.errors.length > 0) {
        console.error(
          `[main:watch ${stamp}] FAILED (${result.errors.length} errors)`,
        );
        return;
      }
      console.log(
        first
          ? `[main:watch ${stamp}] initial build OK — watching src/main and repo-root src`
          : `[main:watch ${stamp}] rebuilt OK — restart Electron to pick it up`,
      );
      first = false;
    });
  },
};

const base = harnessBundleOptions();
const options = {
  ...base,
  absWorkingDir: packageDir,
  entryPoints: { index: 'src/main/bootstrap.ts' },
  platform: 'node',
  format: 'esm',
  splitting: true,
  metafile: true,
  outdir,
  chunkNames: 'chunks/[name]-[hash]',
  // node-pty is a native addon: it resolves its own .node binary relative to
  // its package directory at runtime, which breaks once the JS is inlined into
  // a bundle chunk. Keep it external so the require resolves to the real
  // installed package (electron-builder ships it via node_modules).
  external: ['electron', 'fsevents', 'node-pty'],
  tsconfig: 'tsconfig.main.json',
  // The Node of the Electron that runs this bundle: 24.22 at the `electron`
  // floor, 45.2.3. The installed package records its ABI, not its Node
  // version, so an `electron` bump updates this by hand.
  target: 'node24.22',
  banner: { js: esmCjsGlobalsBanner },
};

if (watch) {
  const context = await esbuild.context({
    ...options,
    plugins: [...options.plugins, reportRebuild],
  });
  await context.watch();
} else {
  await rm(outdir, { force: true, recursive: true });
  const { metafile } = await esbuild.build(options);
  assertNoProviderSdkAtStartup(metafile);
}
