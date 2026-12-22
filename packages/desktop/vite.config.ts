import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Shared aliases keep desktop renderer imports aligned with extension webviews.
import { aliases, dedupe } from '../../scripts/aliases.mjs';

export default defineConfig({
  base: './',
  root: resolve(import.meta.dirname, 'src/renderer'),
  // These entry points are loaded together by monacoLoader.ts.
  // Discovering them only after Electron starts invalidates the optimizer's
  // common chunks and forces a reload while the renderer is bootstrapping.
  optimizeDeps: {
    include: [
      'monaco-editor/editor/editor.api.js',
      'monaco-editor/features/register.all.js',
      'monaco-editor/languages/register.all.js',
      'monaco-editor/languages/features/register.all.js',
    ],
  },
  build: {
    outDir: resolve(import.meta.dirname, 'dist/renderer'),
    emptyOutDir: true,
    target: 'es2022',
    // Electron supports native light-dark(). Lowering it to OS media queries
    // prevents the in-app theme preference from recoloring inherited tokens.
    cssTarget: 'chrome140',
    rolldownOptions: {
      input: resolve(import.meta.dirname, 'src/renderer/index.html'),
    },
  },
  resolve: {
    alias: aliases,
    dedupe: [...dedupe],
  },
});
