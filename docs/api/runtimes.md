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

Cloudflare restarts an object at every deployment, and at other times. It does not wait for a run to finish. An alarm continues it. `pendingWork` tells you which runs to resume, and when to look again:

<!-- prettier-ignore -->
```ts
// Also call `setAlarm` before you start a run.
async alarm() {
  const { working, nextAt } = await this.runtime.runPromise(
    Effect.gen(function* () {
      const session = yield* openSession;
      const read = () =>
        pendingWork(session.view.current().listing, Date.now());
      for (const id of read().resumable)
        yield* session
          .resume(id, { interactive: true })
          .pipe(Effect.ignore({ log: 'Warn' }));
      return read();
    }),
  );
  const next = working ? Date.now() + 30_000 : nextAt;
  if (next !== undefined) await this.ctx.storage.setAlarm(next);
}
```

While a run works, the alarm rings every half minute, which keeps the object in memory. Once none does, it rings at `nextAt`: the time an agent asked to go on with `wake`, or the time a failed turn is sent again. The object can leave memory until then.

This works for any host that starts its own process: a scheduled job can read `pendingWork` too.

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
| `wake`, from `memoryWorkflow`          |                                       |

For `fileOps`, give the project [a machine of its own](#files-and-commands-on-another-machine).

Take `codemode` from `@texra-ai/worldline/cloudflare`, as above. The one in `harnessBuiltins` runs each script on a thread of its own, which a Worker cannot start. So do not pass `harnessBuiltins` here.

### Limits

- **One value can hold 8 MB** once compressed. A larger tool result ends the run with an error.
- **A script can use 32 MB of memory.** All the objects in one JavaScript process share 128 MB. While a script computes, its object answers nothing else. While it waits for a tool or an agent, the object goes on as usual.
- **A Worker must start within one second.** Worldline uses a large part of that. Measure yours with `npx wrangler check startup`.
- **Use wrangler 4.159 or later.** The runtime in earlier versions cannot compress large results.

## A store of your own

A store is a `StoreDriver`: it opens a SQLite database and runs statements on it. Write one to encrypt the file, for example, or to use another SQLite library.

It must answer in the same call. A database reached over a network, such as Postgres or D1, cannot be a store.

`checkStoreDriver` checks everything Worldline relies on. Run it on yours before you trust it with a project:

```ts
import { checkStoreDriver } from '@texra-ai/worldline/testing';

await Effect.runPromise(
  checkStoreDriver('/tmp/check').pipe(Effect.provide(myStore)),
);
```

## Files and commands on another machine

A project can be in a container or a virtual machine, away from the process that runs Worldline. Say how to reach it when you open its session:

<!-- prettier-ignore -->
```ts
const session = yield* sessions.open(roots, {
  persistent: true,
  machine: Layer.merge(filesOfMyContainer, commandsInMyContainer),
});
```

`machine` holds two services of Effect: a `FileSystem` and a `ChildProcessSpawner`. The file tools and `bash` use them as they are. Each project can have its own.

- **On the machine:** the project's files, commands, `AGENTS.md`, `.env` and skills, and the programs that plugins look for.
- **Still here:** the run history, the agents' notes, saved outputs and your own skills. An agent can read them with its file tools, but not from a command.
- **Also here:** MCP servers, and agents such as Codex.

A command arrives as a line for `/bin/sh`, with the variables your process would give it. Pass on only those the machine should see.

Two sessions are the same one when their `roots.storage` is the same, and `nodeWorkspaceRoots` derives that from the folder's path. If two machines both call the folder `/workspace`, give each a `storage` of its own:

<!-- prettier-ignore -->
```ts
const session = yield* sessions.open(
  { ...roots, storage: `${roots.storage}-${containerId}` },
  { persistent: true, machine },
);
```

[The complete program](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/17-project-machine.ts) opens two projects, each on a machine of its own.
