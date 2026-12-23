import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { viteResolve } from '../../../scripts/aliases.mjs';

export default defineConfig({
  root: import.meta.dirname,
  server: {
    port: 5178,
    strictPort: true,
    fs: { allow: [resolve(import.meta.dirname, '../../..')] },
  },
  resolve: viteResolve(),
});
