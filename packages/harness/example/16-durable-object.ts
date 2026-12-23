/**
 * Example 16 — a session in a Cloudflare Durable Object.
 *
 * The object's own SQLite holds the run history (`durableObjectStore`), so a
 * later request finds it after the object was evicted or restarted. Give each
 * project an object of its own, open its session with `persistent: true`, and
 * set the `nodejs_compat` flag.
 *
 * Workers start no child process and compile no WebAssembly, so commands and
 * the `script` tool are unavailable; your own tools and the model work.
 * `_workerd.mjs` runs this file in `workerd`, the runtime Cloudflare uses.
 */
import { Effect, Layer, Stream } from 'effect';
import { responseText, Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import {
  durableObjectStore,
  type DurableObjectStorage,
} from '@texra-ai/worldline/cloudflare';

import { checkStoreDriver } from './_stores.ts';
import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

export class ProjectObject {
  readonly #storage: DurableObjectStorage;

  constructor(ctx: { readonly storage: DurableObjectStorage }) {
    this.#storage = ctx.storage;
  }

  async fetch(request: Request): Promise<Response> {
    const store = durableObjectStore(this.#storage);
    if (new URL(request.url).pathname === '/check') {
      await Effect.runPromise(
        checkStoreDriver('/check').pipe(Effect.provide(store)),
      );
      return new Response('the driver holds what Worldline relies on');
    }

    const { platform, route } = await makeExampleWorkspace(
      [{ text: 'Kept in a Durable Object.' }],
      '/tmp',
      store,
    );
    const program = Effect.gen(function* () {
      const sessions = yield* Sessions;
      const session = yield* sessions.open(platform.roots, {
        persistent: true,
      });
      const before = yield* session.listRuns();
      const run = yield* session.start({
        label: 'writer',
        system: 'Answer in one sentence.',
        tools: [],
        instruction: 'Where is this kept?',
        model: route.model,
      });
      const text = yield* Stream.mkString(run.events.pipe(responseText));
      const { outcome } = yield* run.result;
      return `${text} (${outcome}, after ${before.length} earlier runs)`;
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Sessions.layer({
          platform,
          plugins: harnessBuiltins,
          client: EXAMPLE_CLIENT,
        }).pipe(Layer.provideMerge(route.transport)),
      ),
    );
    return new Response(await Effect.runPromise(program));
  }
}

interface Env {
  readonly PROJECTS: {
    readonly idFromName: (name: string) => unknown;
    readonly get: (id: unknown) => {
      readonly fetch: (request: Request) => Promise<Response>;
    };
  };
}

export default {
  fetch: (request: Request, { PROJECTS }: Env): Promise<Response> =>
    PROJECTS.get(PROJECTS.idFromName(new URL(request.url).pathname)).fetch(
      request,
    ),
};
