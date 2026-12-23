// Writes the API reference of the SDK packages: `packages/<package>/docs/api/`,
// one page per entry in the package's `exports`, with each export's TSDoc and
// declaration. The pages are not committed: `pnpm pack` and the website's
// build write them.
//
//   node scripts/api-reference.mjs    (`npm run docgen`)

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { sdkEntries } from './sdk-package-entries.mjs';
import { compilerOptions } from './tsProject.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');

const entries = ['packages/harness', 'packages/llm'].flatMap((dir) => {
  const manifest = JSON.parse(
    readFileSync(path.join(rootDir, dir, 'package.json'), 'utf8'),
  );
  return Object.entries(sdkEntries(manifest)).map(([subpath, { source }]) => ({
    name: path.posix.join(manifest.name, subpath),
    source: `${dir}/${path.posix.normalize(source)}`,
    page: `${dir}/docs/api/${subpath === '.' ? 'index' : subpath.slice(2)}.md`,
  }));
});

const program = ts.createProgram(
  entries.map(({ source }) => path.join(rootDir, source)),
  {
    ...compilerOptions(path.join(rootDir, 'tsconfig.build.json')),
    noEmit: true,
  },
);
const checker = program.getTypeChecker();

/** The `description` of a settings row written as an object literal
 *  (`{ key, title, description, ... }`), which states its meaning as data;
 *  '' for any other declaration. */
function rowDescription(declaration) {
  let value = ts.isVariableDeclaration(declaration)
    ? declaration.initializer
    : undefined;
  while (
    value != null &&
    (ts.isSatisfiesExpression(value) ||
      ts.isAsExpression(value) ||
      ts.isParenthesizedExpression(value))
  )
    value = value.expression;
  if (value == null || !ts.isObjectLiteralExpression(value)) return '';
  const field = (name) =>
    value.properties.find(
      (entry) =>
        ts.isPropertyAssignment(entry) &&
        entry.name.getText() === name &&
        ts.isStringLiteralLike(entry.initializer),
    )?.initializer.text;
  return field('key') === undefined ? '' : (field('description') ?? '');
}

/** An export's TSDoc as markdown: its comment, then its tags. */
function docText(symbol, declaration) {
  const comment =
    ts.displayPartsToString(symbol.getDocumentationComment(checker)) ||
    rowDescription(declaration);
  const tags = symbol.getJsDocTags(checker).map((tag) => {
    // Continuation lines stay inside the tag's bullet.
    const text = ts.displayPartsToString(tag.text).replace(/\n/g, '\n  ');
    return `- \`@${tag.name}\`${text === '' ? '' : ` ${text}`}`;
  });
  return [comment, tags.join('\n')].filter((part) => part !== '').join('\n\n');
}

/** An export's declaration as written, without bodies: a function's
 *  signature, a class's heading, a constant's declared or inferred type. A
 *  long inferred type is shortened as an editor's hover shows it; the
 *  package's declarations hold it in full. */
function declarationText(name, symbol, declaration) {
  const upTo = (node) =>
    declaration
      .getText()
      .slice(0, node.getStart() - declaration.getStart())
      .trimEnd();
  const written = (text) =>
    text.replace(/^export (?:declare )?(?:default )?/, '');
  if (ts.isFunctionDeclaration(declaration) && declaration.body != null)
    return written(upTo(declaration.body));
  if (ts.isClassDeclaration(declaration))
    return written(
      upTo(
        declaration
          .getChildren()
          .find((child) => child.kind === ts.SyntaxKind.OpenBraceToken),
      ),
    );
  if (!ts.isVariableDeclaration(declaration))
    return written(declaration.getText());
  const type =
    declaration.type?.getText() ??
    checker.typeToString(
      checker.getTypeOfSymbolAtLocation(symbol, declaration),
    );
  return `const ${name}: ${type}`;
}

/** The entry file's leading `/** ... * /` comment, stripped to markdown. */
function moduleDocText(sourceFile) {
  const comment = /^\/\*\*([\s\S]*?)\*\//.exec(sourceFile.getFullText());
  return (comment?.[1] ?? '').replace(/^[ \t]*\*[ \t]?/gm, '').trim();
}

for (const page of new Set(entries.map((entry) => path.dirname(entry.page))))
  rmSync(path.join(rootDir, page), { recursive: true, force: true });
for (const { name, source, page } of entries) {
  const sourceFile = program.getSourceFile(path.join(rootDir, source));
  const sections = checker
    .getExportsOfModule(checker.getSymbolAtLocation(sourceFile))
    .toSorted((left, right) => left.name.localeCompare(right.name, 'en'))
    .map((exported) => {
      const symbol =
        exported.flags & ts.SymbolFlags.Alias
          ? checker.getAliasedSymbol(exported)
          : exported;
      const [declaration] = symbol.declarations;
      return [
        `## ${exported.name}`,
        docText(symbol, declaration),
        `\`\`\`ts\n${declarationText(exported.name, symbol, declaration)}\n\`\`\``,
      ];
    });
  const file = path.join(rootDir, page);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${[`# \`${name}\``, moduleDocText(sourceFile), ...sections.flat()].filter((part) => part !== '').join('\n\n')}\n`,
  );
}
console.log(`API reference: ${entries.length} pages written`);
