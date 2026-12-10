// Generates two documents for each core package entry, from one type-checked
// program over the entries read from each package's `exports`:
// - the public-surface report (config/api-reports/<package>[.<subpath>].api.md):
//   one line per export, with its kind and type, so a change to the public
//   surface shows up as a diff in review;
// - the API reference (packages/<package>/docs/api/<entry>.md), shipped in the
//   package: each export's TSDoc and declaration, for a reader of the package.
//
// Each file must match what the package exports produce; any difference
// fails, so the diff of the public surface shows up in the PR that changes
// it.
//
//   node scripts/check-api-report.mjs          check the committed files
//   node scripts/check-api-report.mjs --write  rewrite them (`npm run docgen`)

import console from 'node:console';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';

import ts from 'typescript';

import { sdkEntries } from './sdk-package-entries.mjs';

const PACKAGES = ['packages/harness', 'packages/llm'];

/** `{ name, subpath, file, report }` for every entry the core packages export. */
function coreEntries(rootDir) {
  return PACKAGES.flatMap((dir) => {
    const manifest = JSON.parse(
      readFileSync(path.join(rootDir, dir, 'package.json'), 'utf8'),
    );
    return Object.entries(sdkEntries(manifest)).map(([subpath, { source }]) => {
      return {
        name: manifest.name,
        subpath,
        file: path.join(rootDir, dir, source),
        report: `${path.basename(dir)}${subpath === '.' ? '' : `.${subpath.slice(2)}`}.api.md`,
        reference: `${dir}/docs/api/${subpath === '.' ? 'index' : subpath.slice(2)}.md`,
      };
    });
  });
}

/** A markdown code span for `text`: its fence is one backtick longer than
 *  the longest backtick run inside (a type can carry a string literal that
 *  quotes code), so the formatter reads it as one span and leaves it alone. */
const codeSpan = (text) => {
  const runs = text.match(/`+/g) ?? [];
  if (runs.length === 0) return `\`${text}\``;
  const fence = '`'.repeat(Math.max(...runs.map((run) => run.length)) + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
};
/** One export's line in a report. */
const reportLine = (name, description) =>
  `- ${codeSpan(name)} — ${codeSpan(description)}`;

function kindOf(declaration) {
  if (ts.isInterfaceDeclaration(declaration)) return 'interface';
  if (ts.isTypeAliasDeclaration(declaration)) return 'type';
  if (ts.isClassDeclaration(declaration)) return 'class';
  if (ts.isEnumDeclaration(declaration)) return 'enum';
  if (ts.isFunctionDeclaration(declaration)) return 'function';
  if (ts.isModuleDeclaration(declaration)) return 'namespace';
  return 'const';
}

const printer = ts.createPrinter({ removeComments: true });
const scratch = ts.createSourceFile('report.ts', '', ts.ScriptTarget.Latest);

/**
 * `typeToString`'s flags, untruncated: an elided `... 17 more ...` would hide
 * a change.
 */
const FULL =
  ts.NodeBuilderFlags.NoTruncation |
  ts.NodeBuilderFlags.UseAliasDefinedOutsideCurrentScope |
  ts.NodeBuilderFlags.AllowUniqueESSymbolType |
  ts.NodeBuilderFlags.IgnoreErrors;

/** Text order, independent of the locale. */
const byText = (left, right) =>
  left.text < right.text ? -1 : left.text > right.text ? 1 : 0;

/**
 * The checker orders a union's members, and a mapped type's properties, by
 * type id, which follows the order the program happened to create them, so
 * an edit anywhere in the program can reorder a printed type. Each union prints with its members sorted by their
 * own text, and each object literal with its properties sorted by name;
 * call, construct and index signatures keep their places.
 */
const sortedTypes = (context) => {
  const { factory } = context;
  const visit = (node) => {
    const visited = ts.visitEachChild(node, visit, context);
    if (ts.isUnionTypeNode(visited)) {
      const members = visited.types
        .map((member) => ({ member, text: printNode(member) }))
        .toSorted(byText)
        .map(({ member }) => member);
      return factory.updateUnionTypeNode(
        visited,
        factory.createNodeArray(members),
      );
    }
    if (ts.isTypeLiteralNode(visited)) {
      const properties = visited.members
        .filter(ts.isPropertySignature)
        .map((member) => ({ member, text: printNode(member.name) }))
        .toSorted(byText)
        .map(({ member }) => member);
      const members = visited.members.map((member) =>
        ts.isPropertySignature(member) ? properties.shift() : member,
      );
      return factory.updateTypeLiteralNode(
        visited,
        factory.createNodeArray(members),
      );
    }
    return visited;
  };
  return visit;
};

function printNode(node) {
  return printer.printNode(ts.EmitHint.Unspecified, node, scratch);
}

/** The node kinds a public alias's shape can be matched by: a keyword, a
 *  literal or a lone reference would rename every other use of it. */
const isShape = (node) =>
  ts.isUnionTypeNode(node) ||
  ts.isIntersectionTypeNode(node) ||
  ts.isTypeLiteralNode(node);

/**
 * A type written by the public alias that names it. The checker keeps an
 * alias's name only where the type was declared through it; a type derived
 * from a schema (`typeof RunSchema.Type`) has no alias to keep, so every
 * signature that takes it would repeat its whole shape, and one added field
 * would rewrite each of them. Each shape a public alias states prints as
 * that alias's name, except in the alias's own line (`self`), which states
 * the shape once.
 */
const namedShapes = (names, self) => (context) => {
  const visit = (node) => {
    if (isShape(node)) {
      const name = names.get(printNode(node));
      if (name !== undefined && name !== self)
        return context.factory.createTypeReferenceNode(name);
    }
    return ts.visitEachChild(node, visit, context);
  };
  return visit;
};

/**
 * `{ checker, print, text }`: `print(node, self)` prints a synthesized type
 * or signature node in a stable order, with the shapes of the packages'
 * public aliases (`{ name, target }` for every entry's exported `type`
 * declarations, `name` as exported) written by name; `text(type, self)` prints a type the same way. A shape two aliases
 * state names neither.
 */
function typePrinter(checker, aliases) {
  const sorted = (node) => {
    if (node == null) throw new Error('The checker could not print a type.');
    return ts.transform(node, [sortedTypes]).transformed[0];
  };
  const owners = new Map();
  for (const { name, target } of aliases) {
    const shape = sorted(
      checker.typeToTypeNode(
        checker.getDeclaredTypeOfSymbol(target),
        undefined,
        FULL,
      ),
    );
    if (!isShape(shape)) continue;
    const key = printNode(shape);
    owners.set(key, (owners.get(key) ?? new Set()).add(name));
  }
  const names = new Map(
    [...owners]
      .filter(([, owner]) => owner.size === 1)
      .map(([key, owner]) => [key, [...owner][0]]),
  );
  const print = (node, self) =>
    printNode(
      ts.transform(sorted(node), [namedShapes(names, self)]).transformed[0],
    );
  return {
    checker,
    print,
    text: (type, self) =>
      print(checker.typeToTypeNode(type, undefined, FULL), self),
  };
}

/**
 * The class a declaration extends, as written, with each type argument
 * printed and each string argument quoted:
 * `Context.Service<ModelFetch, { ... }>()("id")`. A base built by a
 * dependency (a service, a tagged error) holds the declared shape in its
 * type arguments, not in members of the class's own.
 */
function baseText(types, declaration) {
  const written = (node) => {
    if (!ts.isCallExpression(node) && !ts.isExpressionWithTypeArguments(node))
      return node.getText();
    const typeArguments = (node.typeArguments ?? []).map((argument) =>
      types.text(types.checker.getTypeFromTypeNode(argument)),
    );
    const generic =
      typeArguments.length === 0 ? '' : `<${typeArguments.join(', ')}>`;
    const called = ts.isCallExpression(node)
      ? `(${node.arguments
          .map((argument) =>
            ts.isStringLiteralLike(argument)
              ? JSON.stringify(argument.text)
              : argument.getText().replaceAll(/\s+/g, ' '),
          )
          .join(', ')})`
      : '';
    return `${written(node.expression)}${generic}${called}`;
  };
  const base = declaration.heritageClauses?.find(
    (heritage) => heritage.token === ts.SyntaxKind.ExtendsKeyword,
  )?.types[0];
  return base === undefined ? undefined : written(base);
}

function describe(types, symbol) {
  const { checker } = types;
  const { target, declaration, kind } = exportTarget(checker, symbol);
  if (declaration == null) return `unknown ${symbol.name}`;
  if (kind === 'interface' || kind === 'type' || kind === 'enum') {
    const text = printer
      .printNode(
        ts.EmitHint.Unspecified,
        declaration,
        declaration.getSourceFile(),
      )
      .replace(/^export (?:declare )?/, '')
      .replaceAll(/\s+/g, ' ');
    if (kind !== 'type') return text;
    // An alias to a type the package does not export changes with that
    // type, so the report carries the resolved shape too.
    const resolved = types.text(
      checker.getDeclaredTypeOfSymbol(target),
      symbol.name,
    );
    return `${text} ≡ ${resolved}`;
  }
  if (kind === 'class') {
    const signatures = (type) =>
      checker
        .getPropertiesOfType(type)
        .filter(
          (member) =>
            member.name !== 'prototype' &&
            // A member only a dependency declares (Effect's `pipe`, a
            // schema class's `ast`) is that dependency's surface, which
            // the base class below names.
            (member.declarations ?? []).some(
              (memberDeclaration) =>
                !memberDeclaration
                  .getSourceFile()
                  .fileName.includes('/node_modules/'),
            ) &&
            !(member.declarations ?? []).some(
              (memberDeclaration) =>
                (ts.getCombinedModifierFlags(memberDeclaration) &
                  (ts.ModifierFlags.Private | ts.ModifierFlags.Protected)) !==
                  0 ||
                (memberDeclaration.name != null &&
                  ts.isPrivateIdentifier(memberDeclaration.name)),
            ),
        )
        .map(
          (member) =>
            // A symbol-keyed member's name carries the compilation's symbol
            // id (`__@iterator@127`), which shifts with any dependency.
            `${member.name.replace(/^__@(.+)@\d+$/, '[$1]')}: ${types.text(checker.getTypeOfSymbolAtLocation(member, declaration))}`,
        )
        .toSorted();
    const staticType = checker.getTypeOfSymbol(target);
    const constructors = staticType
      .getConstructSignatures()
      .map((signature) =>
        types.print(
          checker.signatureToSignatureDeclaration(
            signature,
            ts.SyntaxKind.ConstructorType,
            undefined,
            FULL,
          ),
        ),
      );
    const statics = signatures(staticType);
    const instance = signatures(checker.getDeclaredTypeOfSymbol(target));
    const base = baseText(types, declaration);
    return `class ${symbol.name}${base === undefined ? '' : ` extends ${base}`} { constructor: ${constructors.join(' | ')}; static: ${statics.join('; ')}; instance: ${instance.join('; ')} }`;
  }
  const type = checker.getTypeOfSymbolAtLocation(target, declaration);
  return `${kind} ${symbol.name}: ${types.text(type)}`;
}

/** The declaration an export names, and its kind. */
function exportTarget(checker, symbol) {
  const target =
    symbol.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(symbol)
      : symbol;
  const declaration = target.declarations?.[0];
  return {
    target,
    declaration,
    kind: declaration == null ? 'unknown' : kindOf(declaration),
  };
}

/** The `description` of a settings row written as an object literal
 *  (`{ key, title, description, ... }`), which states its meaning as data;
 *  '' for any other declaration. */
function rowDescription(declaration) {
  let value =
    declaration != null && ts.isVariableDeclaration(declaration)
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
  const field = (name) => {
    const property = value.properties.find(
      (entry) =>
        ts.isPropertyAssignment(entry) && entry.name.getText() === name,
    );
    return property != null && ts.isStringLiteralLike(property.initializer)
      ? property.initializer.text
      : undefined;
  };
  return field('key') === undefined ? '' : (field('description') ?? '');
}

/** An export's TSDoc as markdown: its comment, then its tags. A settings
 *  row with no comment of its own is summarized by its `description`. */
function docText(checker, target) {
  const comment =
    ts.displayPartsToString(target.getDocumentationComment(checker)) ||
    rowDescription(target.declarations?.[0]);
  const tags = target.getJsDocTags(checker).map((tag) => {
    // Continuation lines stay inside the tag's bullet.
    const text = ts.displayPartsToString(tag.text).replace(/\n/g, '\n  ');
    return `- \`@${tag.name}\`${text === '' ? '' : ` ${text}`}`;
  });
  return [comment, tags.join('\n')].filter((part) => part !== '').join('\n\n');
}

/** An export's declaration as written, without bodies: a function's
 *  signature, a class's heading, a constant's declared or inferred type. */
function declarationText(types, symbol) {
  const { target, declaration, kind } = exportTarget(types.checker, symbol);
  if (declaration == null) return `unknown ${symbol.name}`;
  const upTo = (node) =>
    declaration
      .getText()
      .slice(0, node.getStart() - declaration.getStart())
      .trimEnd();
  const written = (text) =>
    text.replace(/^export (?:declare )?(?:default )?/, '');
  if (ts.isFunctionDeclaration(declaration) && declaration.body != null)
    return written(upTo(declaration.body));
  if (ts.isClassDeclaration(declaration)) {
    const open = declaration
      .getChildren()
      .find((child) => child.kind === ts.SyntaxKind.OpenBraceToken);
    return written(open == null ? declaration.getText() : upTo(open));
  }
  if (kind !== 'const') return written(declaration.getText());
  const type =
    ts.isVariableDeclaration(declaration) && declaration.type != null
      ? declaration.type.getText()
      : types.text(
          types.checker.getTypeOfSymbolAtLocation(target, declaration),
        );
  return `const ${symbol.name}: ${type}`;
}

/** The entry file's leading `/** ... * /` comment, stripped to markdown. */
function moduleDocText(sourceFile) {
  const full = sourceFile.getFullText();
  const range = ts.getLeadingCommentRanges(full, 0)?.[0];
  if (range == null || !full.startsWith('/**', range.pos)) return '';
  return full
    .slice(range.pos + 3, range.end - 2)
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trimEnd())
    .join('\n')
    .trim();
}

/** The module comment and each export's heading, TSDoc and declaration. */
const referenceText = (types, sourceFile, entry, source, exports) => {
  const intro = moduleDocText(sourceFile);
  return [
    `# \`${entry}\``,
    '',
    `<!-- Generated from \`${source}\` by \`npm run docgen\`; do not edit. -->`,
    ...(intro === '' ? [] : ['', intro]),
    ...exports.flatMap((symbol) => {
      const doc = docText(
        types.checker,
        exportTarget(types.checker, symbol).target,
      );
      return [
        '',
        `## ${symbol.name}`,
        ...(doc === '' ? [] : ['', doc]),
        '',
        '```ts',
        declarationText(types, symbol),
        '```',
      ];
    }),
    '',
  ].join('\n');
};

/** Directories (repo-relative) whose files `apiReports` writes in full. */
const GENERATED_DIRS = [
  'config/api-reports',
  'packages/harness/docs/api',
  'packages/llm/docs/api',
];

/** Repo-relative path → text: the report and the reference of each core
 *  package entry. */
function apiReports(rootDir) {
  const list = coreEntries(rootDir);
  const configPath = path.join(rootDir, 'tsconfig.build.json');
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, rootDir);
  const program = ts.createProgram(
    list.map(({ file }) => file),
    { ...options, noEmit: true },
  );
  const checker = program.getTypeChecker();
  const exported = new Map(
    list.map(({ file }) => [
      file,
      checker
        .getExportsOfModule(
          checker.getSymbolAtLocation(program.getSourceFile(file)),
        )
        // English order on every machine: the report is committed, and
        // the default locale follows `LANG` (Czech sorts `ch` after `h`).
        .toSorted((left, right) => left.name.localeCompare(right.name, 'en')),
    ]),
  );
  const types = typePrinter(
    checker,
    [...exported.values()]
      .flat()
      .map((symbol) => ({
        name: symbol.name,
        ...exportTarget(checker, symbol),
      }))
      .filter(({ kind }) => kind === 'type'),
  );
  return new Map(
    list.flatMap(({ name, subpath, file, report, reference }) => {
      const sourceFile = program.getSourceFile(file);
      const exports = exported.get(file);
      const lines = exports.map((symbol) =>
        reportLine(symbol.name, describe(types, symbol)),
      );
      const entry = subpath === '.' ? name : `${name}/${subpath.slice(2)}`;
      const source = path.relative(rootDir, file);
      return [
        [
          `config/api-reports/${report}`,
          [
            `# \`${entry}\` API report`,
            '',
            `Generated from \`${source}\` by \`npm run docgen\`; do not edit. A diff here is a change to the public surface the packages declare; a class lists its own members after the base it extends.`,
            '',
            `Exports: ${exports.length}`,
            '',
            ...lines,
            '',
          ].join('\n'),
        ],
        [reference, referenceText(types, sourceFile, entry, source, exports)],
      ];
    }),
  );
}

const rootDir = path.resolve(import.meta.dirname, '..');
const { values } = parseArgs({
  options: { write: { type: 'boolean', default: false } },
});
const problems = [];
const existing = new Set(
  GENERATED_DIRS.flatMap((dir) => {
    mkdirSync(path.join(rootDir, dir), { recursive: true });
    return readdirSync(path.join(rootDir, dir))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `${dir}/${name}`);
  }),
);
for (const [name, text] of apiReports(rootDir)) {
  existing.delete(name);
  const file = path.join(rootDir, name);
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (current === text) continue;
  if (values.write) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  } else
    problems.push(
      `${name} ${current == null ? 'is missing' : 'differs from the package exports'}: run \`npm run docgen\` and review the diff`,
    );
}
for (const name of existing)
  problems.push(`${name} has no package entry: delete it`);
if (problems.length > 0) {
  console.error(
    `api-report: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`,
  );
  process.exitCode = 1;
} else
  console.log(
    values.write
      ? 'api-report: API reports and references rewritten'
      : 'api-report: API reports and references match the package exports',
  );
