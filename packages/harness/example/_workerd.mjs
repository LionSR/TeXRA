// Runs `16-durable-object.ts` in `workerd`, the runtime behind Cloudflare
// Workers, through Miniflare: bundled as a deployment is, once, then again
// after a restart, which must find the first run in the object's storage.
import { rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { Miniflare } from 'miniflare';

const bundle = await build({
  entryPoints: ['16-durable-object.ts'],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'node',
  conditions: ['workerd'],
  // `_support.ts` imports it under Bun alone.
  external: ['@texra-ai/worldline/bun'],
  logLevel: 'error',
  // A bundled CommonJS dependency's `require` of a Node built-in.
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire('/');",
  },
});
const storage = mkdtempSync(join(tmpdir(), 'texra-durable-object-'));

/** What a fresh `workerd` over the same storage answers to `path`. */
async function ask(path) {
  const miniflare = new Miniflare({
    modules: [
      {
        type: 'ESModule',
        path: 'index.mjs',
        contents: bundle.outputFiles[0].text,
      },
    ],
    compatibilityDate: '2026-07-01',
    compatibilityFlags: ['nodejs_compat'],
    durableObjects: {
      PROJECTS: { className: 'ProjectObject', useSQLite: true },
    },
    durableObjectsPersist: storage,
  });
  try {
    const response = await miniflare.dispatchFetch(`http://example${path}`);
    const text = await response.text();
    if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
    return text;
  } finally {
    await miniflare.dispose();
  }
}

for (const [path, expected] of [
  ['/check', 'the driver holds what Worldline relies on'],
  ['/project', 'Kept in a Durable Object. (completed, after 0 earlier runs)'],
  ['/project', 'Kept in a Durable Object. (completed, after 1 earlier runs)'],
]) {
  const answer = await ask(path);
  if (answer !== expected) throw new Error(`${path} answered: ${answer}`);
  console.log(`[16] ${answer}`);
}
rmSync(storage, { force: true, recursive: true });
