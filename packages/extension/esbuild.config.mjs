// @ts-check
import * as esbuild from 'esbuild';

import { harnessBundleOptions } from '../../scripts/code-sandbox-worker.mjs';
import { esmCjsGlobalsBanner } from '../../scripts/esm-cjs-globals-banner.mjs';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const base = harnessBundleOptions();

/**
 * The extension host's bundle: ES modules, split so that activation loads
 * only what it runs, and a provider SDK or the script sandbox loads with its
 * first use. `.mjs` is what tells VS Code to import it.
 */
const extensionConfig = {
  ...base,
  entryPoints: { extension: './src/extension.ts' },
  outdir: './dist',
  outExtension: { '.js': '.mjs' },
  chunkNames: 'chunks/[name]-[hash]',
  splitting: true,
  platform: 'node',
  // The Node of the Electron that runs VS Code's extension host, at the
  // `engines.vscode` floor: VS Code 1.125 ships Electron 42, on Node 24.15.
  target: 'node24.15',
  format: 'esm',
  sourcemap: production ? false : 'linked',
  minify: production,
  tsconfig: '../../tsconfig.json',
  external: [
    'vscode', // VS Code API - provided at runtime
    'fsevents', // macOS native module
  ],
  logLevel: 'info',
  // Keep unqualified browser `navigator` probes inside bundled dependencies on
  // the Node path instead of touching VS Code's deprecated extension-host
  // navigator shim. Webview bundles are built separately and keep the real
  // browser navigator.
  banner: { js: `${esmCjsGlobalsBanner}\nconst navigator = undefined;` },
  define: {
    ...base.define,
    'process.env.NODE_ENV': production ? '"production"' : '"development"',
  },
};

async function main() {
  try {
    if (watch) {
      // Watch mode
      const ctx = await esbuild.context(extensionConfig);
      await ctx.watch();
      console.log('[esbuild] Watching for changes...');
    } else {
      // Single build
      await esbuild.build(extensionConfig);
    }
  } catch (error) {
    console.error('Build failed:', error);
    process.exit(1);
  }
}

main();
