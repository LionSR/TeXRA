import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import ts from 'typescript';

import { moduleReference } from '../../../scripts/tsProject.mjs';

export async function isFile(filePath) {
  try {
    return (await stat(filePath)).isFile();
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Imports in an emitted declaration, with the quoted literal's source span. */
export function parseDeclaration(file, source) {
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const imports = [];
  function visit(node) {
    const literal = moduleReference(node);
    if (literal && ts.isStringLiteral(literal)) {
      imports.push({
        specifier: literal.text,
        start: literal.getStart(syntax),
        end: literal.end,
      });
    }
    ts.forEachChild(node, visit);
  }
  visit(syntax);
  return { syntax, imports };
}

/** The declaration a relative `specifier` in `declaration` names, as spelled:
 *  one without an extension is still without it. */
export function besideDeclaration(declaration, specifier) {
  return path.resolve(
    path.dirname(declaration),
    specifier.replace(/\.mjs$/u, '.d.mts').replace(/\.js$/u, '.d.ts'),
  );
}

const uncommented = ts.createPrinter({ removeComments: true });

/** The declarations reachable from the published entries, all regular files in dist. */
export async function reachableDeclarations(entries, available) {
  const pending = [...entries];
  const visited = new Map();
  while (pending.length > 0) {
    const declaration = pending.pop();
    if (visited.has(declaration)) continue;
    if (!available.has(declaration)) {
      throw new Error(
        `Published entry does not name a packaged declaration: ${declaration}`,
      );
    }
    const { syntax, imports } = parseDeclaration(
      declaration,
      await readFile(declaration, 'utf8'),
    );
    visited.set(declaration, { text: uncommented.printFile(syntax), imports });
    for (const { specifier } of imports) {
      if (!specifier.startsWith('.')) continue;
      let target = besideDeclaration(declaration, specifier);
      if (!available.has(target) && path.extname(target) === '') {
        target = `${target}.d.ts`;
      }
      if (!available.has(target)) {
        throw new Error(
          `Declaration ${declaration} refers to a target missing from the packaged declarations: ${specifier}`,
        );
      }
      pending.push(target);
    }
  }
  return visited;
}
