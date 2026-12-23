#!/usr/bin/env node
/**
 * The first module of the CLI's bundle and of the background service's: what
 * has to happen before the program's own modules load, then the program. It
 * imports nothing but Node, so nothing else loads ahead of it.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs';
import {
  enableCompileCache,
  flushCompileCache,
  registerHooks,
} from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// node:sqlite, which the session store is built on, prints an
// ExperimentalWarning on every start in the Node versions TeXRA supports.
// Only that one is dropped.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = (warning: string | Error, ...rest: unknown[]) => {
  const [first] = rest;
  const type =
    typeof first === 'object' && first && 'type' in first ? first.type : first;
  if (type === 'ExperimentalWarning' && String(warning).startsWith('SQLite'))
    return;
  Reflect.apply(emitWarning, process, [warning, ...rest]);
};

// Compiled code is kept under the user's own home, not Node's default shared
// temporary directory, where another user could plant code for this process
// to load. Each version has its own, since its file names are its own, and
// several can be installed: the CLI beside the extension's and the desktop's
// service. A version's first start removes the ones no start has used for a
// month. With no home directory (`homedir` throws) the program starts
// without one.
try {
  const caches = join(homedir(), '.texra', 'compile-cache');
  const cache = join(caches, process.env.TEXRA_BUILD_VERSION || 'unknown');
  const now = new Date();
  if (!existsSync(cache)) {
    mkdirSync(cache, { recursive: true });
    const monthAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;
    for (const name of readdirSync(caches)) {
      const other = join(caches, name);
      if (statSync(other).mtimeMs < monthAgo)
        rmSync(other, { recursive: true, force: true });
    }
  }
  utimesSync(cache, now, now);
  enableCompileCache(cache);
} catch {}

/**
 * Reads the build's chunks into memory, where every later import finds them.
 * A service runs its tasks to the end while an upgrade replaces the files it
 * was started from, and a chunk it had not needed until then would be gone.
 */
function holdChunks(): void {
  const directory = import.meta.dirname;
  const held = new Map(
    readdirSync(directory)
      .filter((name) => name.startsWith('chunk-'))
      .map((name) => {
        const path = join(directory, name);
        return [pathToFileURL(path).href, readFileSync(path)];
      }),
  );
  registerHooks({
    resolve(specifier, context, next) {
      const url = URL.parse(specifier, context.parentURL)?.href;
      return url !== undefined && held.has(url)
        ? { url, format: 'module', shortCircuit: true }
        : next(specifier, context);
    },
    load(url, context, next) {
      const source = held.get(url);
      return source
        ? { format: 'module', source, shortCircuit: true }
        : next(url, context);
    },
  });
}
// Once the start is over, so that neither it nor a short command waits. The
// cache is otherwise written at a clean exit only, and closing the terminal's
// window is not one.
setTimeout(() => {
  holdChunks();
  flushCompileCache();
}, 1000).unref();

const { run } = await (process.env.TEXRA_CLI_PROGRAM === 'service'
  ? import('./texraServe')
  : import('./texra'));
await run();
