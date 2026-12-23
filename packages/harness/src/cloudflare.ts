/**
 * Stores in a Cloudflare Durable Object's SQLite database, for a program that
 * runs in one: `nodePlatform({ …, store: durableObjectStore(ctx.storage) })`
 * under the `nodejs_compat` flag, with one object per project, one
 * `Sessions.layer` per object and every session opened with
 * `persistent: true`.
 *
 * > **Guide:** Read [Bun, Cloudflare and other stores](/api/runtimes) for the
 * > plugins to leave out and the alarm that resumes a run.
 *
 * Workers start no child process and no worker thread and compile no
 * WebAssembly at run time, so commands and the `script` tool are unavailable
 * there. Needs the optional peer `@effect/sql-sqlite-do`.
 */
export {
  durableObjectStore,
  type DurableObjectStorage,
} from '@platform/defaults/durableObjectStore';
