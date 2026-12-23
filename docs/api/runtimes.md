# Bun, Cloudflare and other stores

Worldline saves every step in SQLite. On Node that is a file. Elsewhere, pass `nodePlatform` a `store`.

## Bun

```bash
bun add @texra-ai/worldline effect @effect/sql-sqlite-bun
```

```ts
import { bunStore } from '@texra-ai/worldline/bun';

const platform = nodePlatform({
  store: bunStore,
  storageDir: './.agents',
  settings,
});
```

You need Bun 1.4 or later. It reads the same files as Node, so you can switch between them.

## Cloudflare Durable Objects

```bash
npm install @texra-ai/worldline effect @effect/sql-sqlite-do
npm install --save-dev wrangler
```

Give each project an object. Its runs are saved in the object's own database.

<!-- prettier-ignore -->
```ts
import { DurableObject } from 'cloudflare:workers';
import { codemode, durableObjectStore } from '@texra-ai/worldline/cloudflare';

export class ProjectObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const home = `/tmp/${ctx.id}`;
    const platform = nodePlatform({
      store: durableObjectStore(ctx.storage),
      storageDir: `${home}/.agents`,
      workspaceDir: home,
      settings,
    });
    // One for the object: every request runs on it.
    this.runtime = ManagedRuntime.make(
      Sessions.layer({ platform, plugins: [myPlugin, codemode], client }),
    );
  }
}
```

Open each session with `persistent: true`. API keys come from the Worker's secrets: `npx wrangler secret put ANTHROPIC_API_KEY`.

### Continue a run after a restart

Cloudflare restarts an object at every deployment, and at other times. It does not wait for a run to finish. An alarm finds the run and continues it:

<!-- prettier-ignore -->
```ts
// Also call `setAlarm` before you start a run.
async alarm() {
  const busy = await this.runtime.runPromise(
    Effect.gen(function* () {
      const session = yield* openSession;
      const runs = yield* session.listRuns();
      const cut = runs.filter(isInterrupted);
      for (const run of cut) yield* session.resume(run.id);
      return cut.length > 0 || runs.some(isLive);
    }),
  );
  if (busy) await this.ctx.storage.setAlarm(Date.now() + 30_000);
}
```

[The complete program](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/16-durable-object.ts) runs on your machine in Cloudflare's runtime, without an API key. Before you deploy one like it, check who is calling.

::: warning
If a run itself ends the object, for example by using all its memory, the alarm starts it again each time, and each time costs a model request. Count the attempts if that can happen.
:::

### What works there

| Works                                  | Does not                              |
| -------------------------------------- | ------------------------------------- |
| Your own tools                         | `fileOps`: commands and lasting files |
| `codemode`: scripts                    | `web_fetch`                           |
| `multiAgent`: agents that start agents | Sessions in memory                    |
| `web_search`                           |                                       |
| `wake`, while the object is in memory  |                                       |

Take `codemode` from `@texra-ai/worldline/cloudflare`, as above. The one in `harnessBuiltins` runs each script on a thread of its own, which a Worker cannot start. So do not pass `harnessBuiltins` here.

### Limits

- **One value can hold 8 MB** once compressed. A larger tool result ends the run with an error.
- **A script can use 32 MB of memory.** All the objects in one JavaScript process share 128 MB. While a script computes, its object answers nothing else. While it waits for a tool or an agent, the object goes on as usual.
- **A Worker must start within one second.** Worldline uses a large part of that. Measure yours with `npx wrangler check startup`.
- **Use wrangler 4.159 or later.** The runtime in earlier versions cannot compress large results.

## A store of your own

A store is a `StoreDriver`: it opens a SQLite database and runs statements on it. Write one to encrypt the file, for example, or to use another SQLite library.

It must answer in the same call. A database reached over a network, such as Postgres or D1, cannot be a store.

[`_stores.ts`](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/_stores.ts) checks everything Worldline relies on. [Run it on yours](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/15-store-drivers.ts) before you trust it with a project.
