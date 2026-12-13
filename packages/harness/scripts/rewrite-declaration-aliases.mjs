import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import ts from 'typescript';

import { compilerOptions } from '../../../scripts/tsProject.mjs';
import { walkFiles } from '../../../scripts/walkFiles.mjs';
import { isFile, parseDeclaration } from './declarations.mjs';

const packageRoot = path.resolve(import.meta.dirname, '..');
const repositoryRoot = path.resolve(packageRoot, '../..');
const outputRoot = path.join(packageRoot, 'dist/types');
const sourceRoot = path.join(packageRoot, 'src');
const options = compilerOptions(
  path.join(repositoryRoot, 'tsconfig.build.json'),
);
const cache = ts.createModuleResolutionCache(
  repositoryRoot,
  (file) => file,
  options,
);

/** The source file an alias in `declaration` names, resolved as `tsc`
 *  resolved it when it emitted the declaration; a package is not one. */
function resolveSource(specifier, declaration) {
  const { resolvedModule } = ts.resolveModuleName(
    specifier,
    path
      .join(sourceRoot, path.relative(outputRoot, declaration))
      .replace(/\.d\.(m?ts)$/u, '.$1'),
    options,
    ts.sys,
    cache,
  );
  return resolvedModule && !resolvedModule.isExternalLibraryImport
    ? path.resolve(resolvedModule.resolvedFileName)
    : undefined;
}

function emittedPath(sourcePath) {
  const relative = path.relative(sourceRoot, sourcePath);
  return path
    .join(outputRoot, relative)
    .replace(/\.d\.ts$/u, '.d.ts')
    .replace(/\.tsx?$/u, '.d.ts')
    .replace(/\.mts$/u, '.d.mts');
}

async function resolveDeclarationSpecifier(specifier, declaration) {
  let emitted;
  if (specifier.startsWith('.')) {
    const candidate = path.resolve(
      path.dirname(declaration),
      specifier.replace(/\.mjs$/u, '.d.mts').replace(/\.js$/u, '.d.ts'),
    );
    emitted = (await isFile(candidate))
      ? candidate
      : (await isFile(`${candidate}.d.ts`))
        ? `${candidate}.d.ts`
        : path.join(candidate, 'index.d.ts');
  } else {
    const source = resolveSource(specifier, declaration);
    if (!source) return undefined;
    emitted = emittedPath(source);
  }
  if (!(await isFile(emitted))) {
    throw new Error(
      `Declaration target for ${specifier} was not emitted: ${emitted}`,
    );
  }
  let relative = path.relative(path.dirname(declaration), emitted);
  relative = relative
    .replaceAll(path.sep, '/')
    .replace(/\.d\.ts$/u, '.js')
    .replace(/\.d\.mts$/u, '.mjs');
  return relative.startsWith('.') ? relative : `./${relative}`;
}

for (const { absolutePath: declaration } of walkFiles(outputRoot, {
  include: (file) => /\.d\.m?ts$/u.test(file),
})) {
  const original = await readFile(declaration, 'utf8');
  let rewritten = '';
  let cursor = 0;
  for (const { specifier, start, end } of parseDeclaration(
    declaration,
    original,
  ).imports) {
    const relative = await resolveDeclarationSpecifier(specifier, declaration);
    if (!relative || relative === specifier) continue;
    rewritten += original.slice(cursor, start) + JSON.stringify(relative);
    cursor = end;
  }
  rewritten += original.slice(cursor);
  if (rewritten !== original) await writeFile(declaration, rewritten);
}
