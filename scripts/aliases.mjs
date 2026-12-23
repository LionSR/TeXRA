/**
 * Shared path aliases derived from tsconfig.json for the Vite, Vitest and
 * oxlint configs, and how every Vite build resolves its modules.
 * The esbuild configs read the root tsconfig themselves.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'typescript';

const rootDir = resolve(import.meta.dirname, '..');

/** The root tsconfig's `paths`, as written: `{ "@alias/*": ["src/path/*"] }`.
 *  Every package tsconfig extends the root and inherits them. */
function loadTsconfigPaths() {
  const tsconfigPath = resolve(rootDir, 'tsconfig.json');
  const { config: tsconfig, error } = ts.parseConfigFileTextToJson(
    tsconfigPath,
    readFileSync(tsconfigPath, 'utf8'),
  );
  if (error) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  }
  return Object.fromEntries(
    Object.entries(tsconfig.compilerOptions.paths).map(([key, targets]) => [
      key,
      Object.freeze(targets),
    ]),
  );
}

export const tsconfigPaths = Object.freeze(loadTsconfigPaths());

/**
 * The root tsconfig's paths as build tool aliases. Each alias lists its
 * directory (or its one file) first.
 *
 * tsconfig format: { "@alias/*": ["src/path/*"] }
 * output format:   { "@alias": "/absolute/path/to/src/path" }
 */
export const aliases = Object.freeze(
  Object.fromEntries(
    Object.entries(tsconfigPaths).map(([key, [target]]) => [
      key.replace('/*', ''),
      resolve(rootDir, target.replace('/*', '')),
    ]),
  ),
);

/**
 * The `resolve` option of every Vite build, built fresh for each: the
 * aliases, and one copy of each package that must not be, or need not be, in
 * a page twice.
 */
export const viteResolve = () => ({
  alias: [
    ...Object.entries(aliases).map(([find, replacement]) => ({
      find,
      replacement,
    })),
    // `markdown-it-texmath` requires KaTeX's CommonJS build, for a caller
    // that hands it no engine. Ours hands it the ES module, so the page would
    // carry both.
    {
      find: /^katex$/,
      replacement: resolve(
        rootDir,
        'packages/texra/node_modules/katex/dist/katex.mjs',
      ),
    },
  ],
  // Resolved from the project root, so the sources a build pulls in from
  // several workspace packages share one copy: Web Awesome and Lit define
  // their custom elements once, and the signals share one graph.
  dedupe: [
    '@awesome.me/webawesome',
    '@lit-labs/signals',
    'lit',
    'signal-polyfill',
  ],
});

/**
 * Root directory of the project.
 */
export { rootDir };
