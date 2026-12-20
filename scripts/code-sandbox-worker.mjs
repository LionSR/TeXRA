// Two things, under the name of one: the esbuild options every bundle of the
// harness's sources starts from (`harnessBundleOptions`, below: the worker
// plugin, the `?raw` text loader, the WASM loader, the build identity and
// `keepNames`), which each host's and the harness's build imports; and the
// code sandbox worker those options embed, which vitest.config.mjs bundles
// alone (`bundleCodeSandboxWorker`).
//
// The worker is embedded in the bundle that imports it. The import
// `virtual:code-sandbox-worker` resolves to the worker entry
// (packages/harness/src/agent/codeSandbox/worker.ts) bundled on its own as CommonJS source
// text, which the host starts with `new Worker(source, { eval: true })`.
//
// Embedding the text rather than emitting a second file is what the QuickJS
// WASM bytes already do (packages/harness/src/agent/codeSandbox/codeSandbox.ts): no host
// resolves a worker path at run time, so the extension's CJS bundle, the
// CLI's single ESM file, the desktop's split ESM chunks and the desktop's
// app.asar all start the same worker without a per-host lookup table.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { build } from 'esbuild';

import workspaceManifest from '../package.json' with { type: 'json' };

const repoRoot = resolve(import.meta.dirname, '..');
export const CODE_SANDBOX_WORKER_ID = 'virtual:code-sandbox-worker';

/**
 * Loads `./file.js?raw` as the file's text: the code a script's realm
 * evaluates (the realm's setup scripts, a plugin's script modules) is
 * written as files and shipped as strings. Vite reads the same suffix
 * itself, so the suites need no plugin.
 *
 * @type {import('esbuild').Plugin}
 */
const rawText = {
  name: 'raw-text',
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /\?raw$/ }, ({ path, resolveDir }) => ({
      path: resolve(resolveDir, path.slice(0, -'?raw'.length)),
      namespace: 'raw-text',
    }));
    pluginBuild.onLoad(
      { filter: /.*/, namespace: 'raw-text' },
      async (args) => ({
        contents: await readFile(args.path, 'utf8'),
        loader: 'text',
        watchFiles: [args.path],
      }),
    );
  },
};

/**
 * Bundles the worker entry. Returns its source text and the files it read,
 * so a watching build rebuilds when any of them changes.
 */
export async function bundleCodeSandboxWorker({ minify = false } = {}) {
  const result = await build({
    absWorkingDir: repoRoot,
    entryPoints: ['packages/harness/src/agent/codeSandbox/worker.ts'],
    bundle: true,
    write: false,
    metafile: true,
    platform: 'node',
    format: 'cjs',
    target: 'node20',
    minify,
    // Error classification reads error names after bundling.
    keepNames: true,
    legalComments: 'none',
    logLevel: 'silent',
    // The QuickJS variant's ESM build calls `createRequire(import.meta.url)`,
    // which CommonJS output leaves undefined. An eval worker's `__filename`
    // is `[worker eval]`, which this resolves against the cwd: any absolute
    // URL serves, since the module only requires Node built-ins once it is
    // handed a compiled WASM module.
    banner: {
      js: 'var importMetaUrl = require("node:url").pathToFileURL(__filename).href;',
    },
    define: { 'import.meta.url': 'importMetaUrl' },
    plugins: [rawText],
    tsconfig: resolve(repoRoot, 'tsconfig.json'),
  });
  return {
    source: result.outputFiles[0].text,
    // A file loaded as text is listed under its plugin's namespace.
    inputs: Object.keys(result.metafile.inputs).map((input) =>
      resolve(repoRoot, input.replace(/^raw-text:/, '')),
    ),
  };
}

/** @type {import('esbuild').Plugin} */
const codeSandboxWorker = {
  name: 'code-sandbox-worker',
  setup(pluginBuild) {
    const minify = pluginBuild.initialOptions.minify === true;
    pluginBuild.onResolve({ filter: /^virtual:code-sandbox-worker$/ }, () => ({
      path: CODE_SANDBOX_WORKER_ID,
      namespace: 'code-sandbox-worker',
    }));
    pluginBuild.onLoad(
      { filter: /.*/, namespace: 'code-sandbox-worker' },
      async () => {
        const { source, inputs } = await bundleCodeSandboxWorker({ minify });
        return { contents: source, loader: 'text', watchFiles: inputs };
      },
    );
  },
};

/**
 * The esbuild `define` entry that stamps the build identity every TeXRA
 * bundle carries: the workspace version from the root package.json, which
 * the release bumps for every package at once and which no host renumbers
 * (a preview VSIX is renumbered in its own manifest only). The background
 * service reports it, and a client retires an older service by it
 * (`BUILD_VERSION` in packages/texra/src/controllers/server/protocol.ts).
 * `TEXRA_BUILD_VERSION` in the build's environment overrides it, for a
 * validation that needs two builds.
 */
function buildIdentityDefine() {
  const version =
    process.env.TEXRA_BUILD_VERSION?.trim() || workspaceManifest.version;
  return { 'process.env.TEXRA_BUILD_VERSION': JSON.stringify(version) };
}

/**
 * The esbuild options every bundle of the harness's sources starts from;
 * each config spreads them and adds its own. They embed the worker, the
 * QuickJS WASM bytes and the script sources, stamp the build identity, and
 * keep class names: the model-error verdict
 * (packages/llm/src/api/verdict.ts) tells a network failure by the SDK
 * error classes' names along the prototype chain, and esbuild renames a
 * class when it minifies or when two bundled modules declare the same name.
 */
export function harnessBundleOptions() {
  return {
    bundle: true,
    loader: { '.wasm': 'binary' },
    plugins: [codeSandboxWorker, rawText],
    define: buildIdentityDefine(),
    keepNames: true,
  };
}
