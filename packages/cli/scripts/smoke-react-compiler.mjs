#!/usr/bin/env node
// Run both Ink trees through the bundle's TSX loader. Only the compiler
// runtime should appear alongside esbuild's normal JSX and source imports.
import { resolve } from 'node:path';

import { build } from 'esbuild';

import { reactCompilerPlugin } from './reactCompilerPlugin.mjs';

const options = {
  absWorkingDir: resolve(import.meta.dirname, '..'),
  entryPoints: ['src/chat/tui/App.tsx', 'src/tui/ui/Select.tsx'],
  outdir: 'dist',
  write: false,
  jsx: 'automatic',
  metafile: true,
};

const plain = await build(options);
const compiled = await build({ ...options, plugins: [reactCompilerPlugin()] });
for (const [file, output] of Object.entries(compiled.metafile.outputs)) {
  const expected = new Set(
    plain.metafile.outputs[file].imports.map(({ path }) => path),
  );
  const actual = new Set(output.imports.map(({ path }) => path));
  const added = actual.difference(expected);
  if (
    !actual.has('react/jsx-runtime') ||
    added.size !== 1 ||
    !added.has('react/compiler-runtime')
  ) {
    throw new Error(
      `Expected React Compiler to add only react/compiler-runtime in ${file}. Imports: ${[...actual].join(', ')}`,
    );
  }
}
console.log('react-compiler smoke: ok');
