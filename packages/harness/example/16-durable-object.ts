/**
 * Example 16 — a project in a Cloudflare Durable Object.
 *
 * The object's own SQLite holds the run history (`durableObjectPlatform`), so a
 * run outlives the instance it began in. Cloudflare restarts an object with
 * every deployment and whenever it moves one, without waiting for a run.
 *
 * 1. `/start` sets an alarm, starts a run and answers while the run goes on.
 * 2. `/runs` reads the same session: the object builds one `Sessions.layer`
 *    and runs every request on it. A second one would be refused, because a
 *    store has one holder.
 * 3. The alarm has the session go on (`session.resumePending`). On a new
 *    instance that resumes the run the last one left: a tool that finished is
 *    not called again. While a run works the alarm rings every half minute,
 *    which keeps the object in memory. Once none does, it rings when the agent
 *    asked to go on (`wake`), and the object can leave memory until then.
 *
 * Give each project an object of its own, open its session with
 * `persistent: true`, and list the plugins that work there. `codemode` comes
 * from `@texra-ai/worldline/cloudflare`, whose scripts need no worker thread.
 * Leave out `fileOps`: Workers start no child process, and its files would
 * last only as long as the instance.
 *
 * `wrangler.jsonc` is its configuration. `_workerd.mjs` runs it in `workerd`,
 * the runtime Cloudflare uses, and answers in the provider's place. This
 * example lets anyone in: check who is calling before you deploy one.
 */
import { Effect, ManagedRuntime, Schema } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import {
  codemode,
  durableObjectPlatform,
  type DurableObjectContext,
} from '@texra-ai/worldline/cloudflare';
import { memoryWorkflow } from '@texra-ai/worldline/builtins';
import {
  definePlugin,
  defineTool,
  executed,
} from '@texra-ai/worldline/plugins';
import { settingsCatalog } from '@texra-ai/worldline/schemas';
import { checkStoreDriver } from '@texra-ai/worldline/testing';

const countWords = defineTool({
  name: 'count_words',
  description: 'Count the words of a text.',
  schema: Schema.Struct({ text: Schema.String }),
  execute: ({ text }) =>
    Effect.sync(() => {
      const words = text.split(/\s+/).filter(Boolean).length;
      return executed(`${words} words`, `Counted ${words} words`);
    }),
});

interface Env {
  readonly PROJECTS: {
    readonly idFromName: (name: string) => unknown;
    readonly get: (id: unknown) => {
      readonly fetch: (request: Request) => Promise<Response>;
    };
  };
  /** How long after one look at a working run the next one is. */
  readonly HEARTBEAT_MS: number;
}

/** The part of the platform's `DurableObjectState` this example uses. */
interface ObjectState extends DurableObjectContext {
  readonly storage: DurableObjectContext['storage'] & {
    readonly setAlarm: (time: number) => Promise<void>;
  };
  readonly abort: (reason: string) => void;
}

export class ProjectObject {
  readonly #ctx: ObjectState;
  readonly #env: Env;
  readonly #platform;
  readonly #openSession;
  readonly #runtime;

  constructor(ctx: ObjectState, env: Env) {
    this.#ctx = ctx;
    this.#env = env;
    const platform = durableObjectPlatform(ctx, {
      settings: settingsCatalog({ namespace: 'example-app', rows: [] }),
    });
    this.#platform = platform;
    this.#runtime = ManagedRuntime.make(
      Sessions.layer({
        platform,
        plugins: [
          definePlugin({ id: 'words', tools: [countWords] }),
          codemode,
          memoryWorkflow,
        ],
        client: { name: 'Example App', id: 'example-app' },
      }),
    );
    this.#openSession = Effect.flatMap(Sessions, (sessions) =>
      sessions.open(platform.roots, { persistent: true }),
    );
  }

  async fetch(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const openSession = this.#openSession;
    switch (pathname) {
      case '/start': {
        // First, so that nothing can end the run before it is set.
        await this.#ctx.storage.setAlarm(this.#heartbeat());
        const start = Effect.gen(function* () {
          const session = yield* openSession;
          const run = yield* session.start({
            label: 'editor',
            system: 'Answer in one sentence.',
            tools: ['count_words'],
            instruction: 'How long is my abstract? "We prove a sharp bound."',
            model: 'anthropic/claude-sonnet-5-6',
            // A conversation: it stays open for what comes after its answer.
            interactive: true,
            // Arranging to go on later asks a person first. Nobody is
            // attached here to answer.
            approval: 'autoApprove',
          });
          return run.runId;
        });
        return Response.json({
          started: await this.#runtime.runPromise(start),
        });
      }
      case '/runs': {
        const read = Effect.gen(function* () {
          const session = yield* openSession;
          return yield* Effect.forEach(yield* session.listRuns(), (run) =>
            Effect.map(session.records.readConversation(run.id), (nodes) => ({
              standing: run.standing.kind,
              calls: nodes.flatMap((node) =>
                node.kind === 'tool-call' ? [node.name] : [],
              ),
              answers: nodes.flatMap((node) =>
                node.kind === 'assistant-text' ? [node.text] : [],
              ),
            })),
          );
        });
        return Response.json(await this.#runtime.runPromise(read));
      }
      // The two below are for `_workerd.mjs`.
      case '/check':
        await Effect.runPromise(
          checkStoreDriver('/check').pipe(
            Effect.provide(this.#platform.services),
          ),
        );
        return Response.json('the driver holds what Worldline relies on');
      case '/abort':
        this.#ctx.abort('ended by the check');
        return new Response();
      default:
        return new Response('Not found', { status: 404 });
    }
  }

  /** The platform calls this at the time `setAlarm` gave, on a new instance
   *  if the last one is gone. */
  async alarm(): Promise<void> {
    const { working, nextAt } = await this.#runtime.runPromise(
      Effect.flatMap(this.#openSession, (session) => session.resumePending()),
    );
    const next = working ? this.#heartbeat() : nextAt;
    if (next !== undefined) await this.#ctx.storage.setAlarm(next);
  }

  #heartbeat(): number {
    return Date.now() + this.#env.HEARTBEAT_MS;
  }
}

export default {
  /** One object per project, named here by the host. */
  fetch: (request: Request, { PROJECTS }: Env): Promise<Response> =>
    PROJECTS.get(PROJECTS.idFromName(new URL(request.url).hostname)).fetch(
      request,
    ),
};
