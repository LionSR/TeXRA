// TypeScript resolves imports to their destination before checking package
// boundaries and the order of the harness's source directories.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { rootDir } from './aliases.mjs';
import { compilerOptions, moduleReference } from './tsProject.mjs';
import { posixRelative, walkFiles } from './walkFiles.mjs';

/** The repository directories each source directory must not import from. */
const zones = [
  // A host is reached through a port.
  {
    in: [
      'packages/harness/src',
      'packages/texra/src',
      'packages/trace-viewer/src',
    ],
    targets: [
      'packages/extension',
      'packages/cli',
      'packages/desktop',
      'src/test-kernel',
    ],
  },
  // The harness takes the app's values as an input.
  { in: ['packages/harness/src'], targets: ['packages/texra'] },
];
const layers = [
  ['logger', 'types'],
  ['utils'],
  ['shared'],
  ['common'],
  ['platform'],
  ['model', 'skills'],
  ['agent', 'tools'],
  ['controllers'],
  ['effect'],
];
const options = compilerOptions(path.join(rootDir, 'tsconfig.json'));
const canonical = ts.sys.useCaseSensitiveFileNames
  ? (file) => file
  : (file) => file.toLowerCase();
const cache = ts.createModuleResolutionCache(rootDir, canonical, options);
// A root entry is its own owner at the final layer. Entries may not import
// one another; a self-reference stays within its owner at any layer.
function classify(file) {
  const [owner] = file.relativePath.split('/');
  const rank =
    owner === file.relativePath
      ? layers.length
      : layers.findIndex((directories) => directories.includes(owner));
  if (rank < 0) throw new Error(`Classify harness source directory: ${owner}`);
  return { rank, owner };
}
const sources = [...new Set(zones.flatMap((zone) => zone.in))];
const files = sources.flatMap((dir) => {
  const targets = zones
    .filter((zone) => zone.in.includes(dir))
    .flatMap((zone) =>
      zone.targets.map((target) => canonical(path.join(rootDir, target))),
    );
  return walkFiles(path.join(rootDir, dir), {
    include: (file) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(file),
  }).map((file) => ({
    ...file,
    location: `${dir}/${file.relativePath}`,
    targets,
    layer:
      dir === 'packages/harness/src' &&
      /\.(?:[cm]?ts|tsx)$/.test(file.relativePath)
        ? classify(file)
        : undefined,
  }));
});
const layersByFile = new Map(
  files
    .filter((file) => file.layer)
    .map((file) => [canonical(file.absolutePath), file.layer]),
);

function crossesHarnessLayer(from, to) {
  if (!from || !to || from.owner === to.owner || to.rank < from.rank)
    return false;
  return !(
    (from.owner === 'agent' && to.owner === 'tools') ||
    (from.owner === 'tools' && to.owner === 'agent')
  );
}

function importTarget(specifier, from) {
  const { resolvedModule } = ts.resolveModuleName(
    specifier,
    from,
    options,
    ts.sys,
    cache,
  );
  if (resolvedModule) return path.resolve(resolvedModule.resolvedFileName);
  // Vite also imports files such as stylesheets and scripts with a ?raw query.
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return;
  const [pathname] = specifier.split(/[?#]/, 1);
  const file = path.resolve(path.dirname(from), pathname);
  if (ts.sys.fileExists(file)) return file;
}

const violations = [];
for (const from of files) {
  const source = ts.createSourceFile(
    from.absolutePath,
    fs.readFileSync(from.absolutePath, 'utf8'),
    ts.ScriptTarget.Latest,
  );
  function visit(node) {
    ts.forEachChild(node, visit);
    // Literal references only. The native plugin loader also imports a URL
    // supplied at runtime, which has no source-tree destination.
    const reference = moduleReference(node);
    if (!reference || !ts.isStringLiteralLike(reference)) return;
    const destination = importTarget(reference.text, from.absolutePath);
    if (!destination) return;
    const target = canonical(destination);
    if (
      !from.targets.some(
        (dir) => target === dir || target.startsWith(dir + path.sep),
      ) &&
      !crossesHarnessLayer(from.layer, layersByFile.get(target))
    )
      return;
    const { line } = source.getLineAndCharacterOfPosition(
      reference.getStart(source),
    );
    violations.push(
      `${from.location}:${line + 1} imports ${posixRelative(rootDir, destination)}`,
    );
  }
  visit(source);
}
if (violations.length) {
  console.error(
    `Imports across package or harness layer boundaries:\n${violations.toSorted().join('\n')}`,
  );
  process.exitCode = 1;
} else {
  console.log(
    `Package and harness layer boundaries hold in ${files.length} source files.`,
  );
}
