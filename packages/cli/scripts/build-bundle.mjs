#!/usr/bin/env node

import console from 'node:console';
import process from 'node:process';
import { chmod, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import manifest from '../package.json' with { type: 'json' };

const reactDevtoolsStub = path.join(
  import.meta.dirname,
  'react-devtools-core-stub.mjs',
);

const {
  values: {
    // `--serve` bundles the headless background service (`texra service run` with no
    // chat TUI), the file the VS Code extension and the desktop app ship.
    serve,
  },
} = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== '--'),
  options: {
    serve: { type: 'boolean' },
  },
});
const configuredOutfile = process.env.TEXRA_CLI_BUNDLE_OUTFILE?.trim();
// A folder each: a build owns every chunk beside its entry.
const outfile =
  configuredOutfile ||
  (serve ? 'dist/serve/texra-serve.js' : 'dist/bin/texra.js');
const outdir = path.dirname(outfile);
const { name: entryName, ext } = path.parse(outfile);

try {
  const [
    { build },
    { reactCompilerPlugin },
    { esmCjsGlobalsBanner },
    { harnessBundleOptions },
    { default: semver },
  ] = await Promise.all([
    import('esbuild'),
    import('./reactCompilerPlugin.mjs'),
    import('../../../scripts/esm-cjs-globals-banner.mjs'),
    import('../../../scripts/code-sandbox-worker.mjs'),
    import('semver'),
  ]);

  const { engines, version } = manifest;
  const base = harnessBundleOptions();
  const { metafile } = await build({
    ...base,
    define: {
      ...base.define,
      'process.env.TEXRA_CLI_PROGRAM': JSON.stringify(
        serve ? 'service' : 'texra',
      ),
      // Ship one React runtime, independent of the shell that runs texra.
      'process.env.NODE_ENV': JSON.stringify('production'),
      // What the bundle knows of its own layout and package
      // (cliContext.ts and cliManifest.ts): every module sits one
      // directory below its `resources/`, and the manifest facts ride in
      // the bundle, so nothing is looked up at run time.
      'process.env.TEXRA_CLI_RESOURCES': JSON.stringify('../resources'),
      'process.env.TEXRA_CLI_MANIFEST': JSON.stringify(
        JSON.stringify({ version, engines }),
      ),
    },
    // Split, so that a start loads only what it runs. The chunks are beside
    // the entry: a path found from a module's own directory is the same in
    // each, and `launch.ts` finds them by their name.
    entryPoints: { [entryName]: 'src/bin/launch.ts' },
    outdir,
    outExtension: { '.js': ext },
    chunkNames: 'chunk-[hash]',
    splitting: true,
    platform: 'node',
    format: 'esm',
    // The lowest Node the package's `engines` admits.
    target: `node${semver.minVersion(engines.node).version}`,
    external: ['fsevents'],
    alias: {
      // Ink statically imports `react-devtools-core` from its `devtools.js`,
      // which is only reached when `process.env.DEV === 'true'`. We never
      // attach to React DevTools from the production CLI, so alias the import
      // to a no-op stub. Avoids pulling the (heavy) real package into the
      // bundle while keeping ink's dynamic-import path resolvable.
      'react-devtools-core': reactDevtoolsStub,
    },
    minify: true,
    sourcemap: false,
    metafile: true,
    legalComments: 'none',
    // esbuild lowers TSX after React Compiler has optimized components.
    plugins: [reactCompilerPlugin(), ...base.plugins],
    jsx: 'automatic',
    // Only launch.ts needs a shebang. A dependency may already supply its own.
    banner: { js: esmCjsGlobalsBanner },
  });

  await chmod(outfile, 0o755);
  // The chunks' names change with their contents, so an earlier build's stay.
  // They go last: a build that fails leaves the one before it working.
  const built = new Set(
    Object.keys(metafile.outputs).map((file) => path.basename(file)),
  );
  for (const name of await readdir(outdir))
    if (name.startsWith('chunk-') && !built.has(name))
      await rm(path.join(outdir, name));
} catch (err) {
  const message = err instanceof Error ? err.message : String(err);
  console.error(`[build-bundle] failed to build ${outfile}.`);
  console.error(
    '[build-bundle] If dependencies are missing, run `corepack pnpm install` from the repo root.',
  );
  console.error(`[build-bundle] ${message}`);
  process.exit(1);
}
