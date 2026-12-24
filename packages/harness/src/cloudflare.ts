/**
 * Worldline in a Cloudflare Durable Object, under the `nodejs_compat` flag:
 * {@link durableObjectPlatform} keeps the run history in the object's own
 * SQLite database, and {@link codemode} runs scripts on the object's own
 * thread. One object per project, one `Sessions.layer` per object, and every
 * session opened with `persistent: true`.
 *
 * > **Guide:** Read [Bun, Cloudflare and other stores](/api/runtimes) for the
 * > plugins to leave out and the alarm that continues a run.
 *
 * Workers start no child process, so commands are unavailable there. Needs the
 * optional peer `@effect/sql-sqlite-do`.
 */
import { currentThread } from '@agent/codeSandbox/currentThread';
import { codemodeOn } from '@builtins/codemode/codemode';
import type { AgentPlatform } from '@platform/agentPlatform';
import {
  durableObjectStore,
  type DurableObjectStorage,
} from '@platform/defaults/durableObjectStore';
import {
  nodePlatform,
  type NodePlatformOptions,
} from '@platform/defaults/nodePlatform';
import type { Plugin } from '@tools/plugins';

export type { DurableObjectStorage };

/** The part of a Durable Object's `ctx` the platform is built from. */
export interface DurableObjectContext {
  readonly id: { readonly toString: () => string };
  readonly storage: DurableObjectStorage;
}

/**
 * The platform of one Durable Object. Its project's folder is under `/tmp`,
 * which lasts as long as the instance, and is named by the object's id:
 * objects can share one JavaScript process, and with it that folder.
 */
export function durableObjectPlatform(
  ctx: DurableObjectContext,
  { settings }: Pick<NodePlatformOptions, 'settings'>,
): AgentPlatform {
  const home = `/tmp/${ctx.id.toString()}`;
  return nodePlatform({
    settings,
    workspaceDir: home,
    storageDir: `${home}/.agents`,
    store: durableObjectStore(ctx.storage),
  });
}

/**
 * The `codemode` of `@texra-ai/worldline/builtins` for a Worker, which has no
 * worker threads: list it in that one's place. A script holds the object only
 * while its own code runs, not while it waits for a tool or an agent. It may
 * take 32 MB of the 128 that every object in the isolate shares.
 */
export const codemode: Plugin = codemodeOn(
  currentThread(async () => (await import('virtual:quickjs-module')).default),
);
