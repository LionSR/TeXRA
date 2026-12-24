/**
 * Worldline in a Cloudflare Durable Object, under the `nodejs_compat` flag:
 * stores in the object's SQLite database, and scripts on the object's own
 * thread. One object per project, one `Sessions.layer` per object, and every
 * session opened with `persistent: true`:
 * `nodePlatform({ …, store: durableObjectStore(ctx.storage) })`.
 *
 * > **Guide:** Read [Bun, Cloudflare and other stores](/api/runtimes) for the
 * > plugins to leave out and the alarm that continues a run.
 *
 * Workers start no child process, so commands are unavailable there. Needs the
 * optional peer `@effect/sql-sqlite-do`.
 */
import { currentThread } from '@agent/codeSandbox/currentThread';
import { codemodeOn } from '@builtins/codemode/codemode';
import type { Plugin } from '@tools/plugins';

export {
  durableObjectStore,
  type DurableObjectStorage,
} from '@platform/defaults/durableObjectStore';

/**
 * The `codemode` of `@texra-ai/worldline/builtins` for a Worker, which has no
 * worker threads: list it in that one's place. A script holds the object only
 * while its own code runs, not while it waits for a tool or an agent. It may
 * take 32 MB of the 128 that every object in the isolate shares.
 */
export const codemode: Plugin = codemodeOn(
  currentThread(async () => (await import('virtual:quickjs-module')).default),
);
