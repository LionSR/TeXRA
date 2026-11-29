// Direct dependencies between harness source directories. TypeScript resolves
// the project's aliases, package entries and relative imports to the same file.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { rootDir } from './aliases.mjs';
import { walkFiles } from './walkFiles.mjs';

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
const src = path.join(rootDir, 'packages/harness/src');
const files = walkFiles(src, {
  include: (file) => /\.(?:[cm]?ts|tsx)$/.test(file),
});
const { config, error } = ts.readConfigFile(
  path.join(rootDir, 'tsconfig.json'),
  ts.sys.readFile,
);
if (error)
  throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
const { options } = ts.parseJsonConfigFileContent(config, ts.sys, rootDir);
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
  return { ...file, rank, owner };
}
const modules = new Map(
  files.map((file) => [canonical(file.absolutePath), classify(file)]),
);

/** Literal module references only. The native plugin loader also imports a URL
 * supplied at runtime, which has no source-tree destination. */
function moduleReference(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    return node.moduleSpecifier;
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
    return node.argument.literal;
  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword
  )
    return node.arguments[0];
}

const violations = [];
for (const from of modules.values()) {
  const source = ts.createSourceFile(
    from.absolutePath,
    fs.readFileSync(from.absolutePath, 'utf8'),
    ts.ScriptTarget.Latest,
  );
  function visit(node) {
    ts.forEachChild(node, visit);
    const reference = moduleReference(node);
    if (!reference || !ts.isStringLiteralLike(reference)) return;
    const { resolvedModule } = ts.resolveModuleName(
      reference.text,
      from.absolutePath,
      options,
      ts.sys,
      cache,
    );
    if (!resolvedModule) return;
    const target = modules.get(
      canonical(path.resolve(resolvedModule.resolvedFileName)),
    );
    if (!target || target.owner === from.owner || target.rank < from.rank)
      return;
    if (
      (from.owner === 'agent' && target.owner === 'tools') ||
      (from.owner === 'tools' && target.owner === 'agent')
    )
      return;
    const { line } = source.getLineAndCharacterOfPosition(
      reference.getStart(source),
    );
    violations.push(
      `${from.relativePath}:${line + 1} imports ${target.relativePath}`,
    );
  }
  visit(source);
}
if (violations.length) {
  console.error(
    `Harness imports across layer boundaries:\n${violations.toSorted().join('\n')}`,
  );
  process.exitCode = 1;
} else {
  console.log(`Harness layer order holds in ${files.length} source files.`);
}
