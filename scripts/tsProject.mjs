/**
 * What the check and build scripts ask the TypeScript API about the
 * project, each asked one way.
 */

import path from 'node:path';

import ts from 'typescript';

/** A tsconfig's compiler options as `tsc` reads them, its `extends`
 *  applied. A config that does not parse throws. */
export function compilerOptions(configFile) {
  const { config, error } = ts.readConfigFile(configFile, ts.sys.readFile);
  if (error)
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  return ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configFile))
    .options;
}

/** The expression that names the module `node` refers to, when it is an
 *  import or export declaration, an `import x = require()`, an `import()`
 *  type or an `import()` call. A call's argument need not be a literal. */
export function moduleReference(node) {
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
