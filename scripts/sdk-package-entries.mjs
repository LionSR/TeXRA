// The workspace sources and the files pnpm publishes describe the same SDK
// subpaths. tsc writes declarations under dist/types with the source layout;
// the manifest chooses each ESM bundle's name independently.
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

/** esbuild uses the published JS path relative to outdir, without its extension. */
export function sdkBundleEntries(manifest) {
  return Object.values(sdkEntries(manifest)).map(
    ({ source, import: bundle }) => ({
      in: source,
      out: bundle.slice('./dist/'.length, -'.js'.length),
    }),
  );
}
