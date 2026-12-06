// The workspace sources and the files pnpm publishes describe the same SDK
// subpaths. tsc writes declarations under dist/types with the source layout;
// the manifest chooses each ESM bundle's name independently.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

function entryPath(file, prefix) {
  return (
    typeof file === 'string' &&
    file.startsWith(prefix) &&
    path.posix.normalize(file) === file.slice(2) &&
    !/[\\%?#*]/u.test(file)
  );
}

export function sdkEntries(manifest) {
  const workspace = manifest.exports;
  const published = manifest.publishConfig.exports;
  const entries = {};
  for (const subpath of new Set([
    ...Object.keys(workspace),
    ...Object.keys(published),
  ])) {
    const source = workspace[subpath];
    const target = published[subpath];
    if (!source || !target) {
      throw new Error(
        `${manifest.name} ${subpath} is missing from ${source ? 'publishConfig.exports' : 'exports'}`,
      );
    }
    if (
      subpath === './package.json' &&
      source === subpath &&
      target === subpath
    )
      continue;
    if (!entryPath(source, './src/') || !/\.(?:tsx?|mts)$/u.test(source)) {
      throw new Error(
        `${manifest.name} ${subpath} does not name a TypeScript source in src: ${source}`,
      );
    }
    const types = source
      .replace('./src/', './dist/types/')
      .replace(/\.(m?)tsx?$/u, '.d.$1ts');
    if (types !== target.types) {
      throw new Error(
        `${manifest.name} ${subpath} publishes ${target.types}; tsc emits ${types} for ${source}`,
      );
    }
    if (
      !entryPath(target.import, './dist/') ||
      !target.import.endsWith('.js')
    ) {
      throw new Error(
        `${manifest.name} ${subpath} does not name an ESM bundle in dist: ${target.import}`,
      );
    }
    entries[subpath] = { source, types, import: target.import };
  }
  return entries;
}

/**
 * The esbuild options both SDK packages build with: one ESM file per
 * published subpath, split into shared chunks, every bare dependency left
 * external. esbuild names each output by its published JS path relative to
 * `outdir`, without the extension.
 */
export function sdkBundleOptions(manifest) {
  return {
    entryPoints: Object.values(sdkEntries(manifest)).map(
      ({ source, import: bundle }) => ({
        in: source,
        out: bundle.slice('./dist/'.length, -'.js'.length),
      }),
    ),
    format: 'esm',
    logLevel: 'info',
    outdir: 'dist',
    packages: 'external',
    platform: 'neutral',
    sourcemap: false,
    splitting: true,
    target: 'es2022',
  };
}

/** Run one Node entry point in `cwd`; a failed step ends the build. */
export function runNode(cwd, args) {
  const { status } = spawnSync(process.execPath, args, {
    cwd,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}

/**
 * Run `tsc` in `cwd`. The entry is the bin's JavaScript file (the package's
 * own `bin` field), not the bin shim, so Windows needs no shell. The package
 * exports no `bin/` path, so it is reached from its package.json.
 */
export function runTsc(cwd, args) {
  const typescript = path.dirname(
    createRequire(import.meta.url).resolve('@typescript/native/package.json'),
  );
  runNode(cwd, [path.join(typescript, 'bin', 'tsc'), ...args]);
}
