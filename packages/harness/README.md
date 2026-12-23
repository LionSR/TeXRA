<div align="center">

# Worldline

**Write long agent work as a program.**

A TypeScript library in which every agent step is saved, so a run resumes after a crash and forks to try another route.

[![npm](https://img.shields.io/npm/v/@texra-ai/worldline?label=npm&color=6F387A&logo=npm&logoColor=white)](https://www.npmjs.com/package/@texra-ai/worldline)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A?style=flat)](./LICENSE.txt)

[Website](https://texra.ai/worldline) · [Get started](https://texra.ai/api/) · [Examples](https://github.com/LionSR/TeXRA/tree/main/packages/harness/example) · [Reference](https://texra.ai/api/harness/)

</div>

## Start

```bash
npm install @texra-ai/worldline effect
export ANTHROPIC_API_KEY=...
export OPENAI_API_KEY=...
```

Set `"type": "module"` in your `package.json`, save this as `start.ts` and run `node start.ts`:

```ts
import { Effect, Stream } from 'effect';
import { responseText, Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { nodePlatform } from '@texra-ai/worldline/node';
import { settingsCatalog } from '@texra-ai/worldline/schemas';

const platform = nodePlatform({
  storageDir: './.agents',
  settings: settingsCatalog({
    namespace: 'my-app',
    rows: [],
    curatedModels: [
      // The models its agents may use.
      'anthropic/claude-sonnet-5-6',
      'openai/gpt-6.2-sol',
    ],
  }),
});

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots, {
    persistent: true,
  });
  const run = yield* session.start({
    system: 'You are a mathematician. Check your work.',
    tools: ['script'],
    instruction: 'Is n² + n + 41 always prime?',
    model: 'anthropic/claude-sonnet-5-6',
  });
  yield* Stream.runForEach(responseText(run.events), (text) =>
    Effect.sync(() => process.stdout.write(text)),
  );
  return yield* run.result;
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: { name: 'My app', id: 'my-app' },
    }),
  ),
);

const { outcome } = await Effect.runPromise(program);
console.log(`\n${outcome}`);
```

The agent can now write a script like this one, which starts four more:

```js
const routes = ['prove it', 'refute it', 'compute it'];

// Three agents that cannot see each other.
const reports = await Promise.all(
  routes.map((route) =>
    self(`Is n² + n + 41 always prime? Try to ${route}.`, {
      fork: false,
    }),
  ),
);

// A different model compares them.
const all = reports.map((r) => r.response).join('\n');
const judge = await self(`Which of these holds?\n${all}`, {
  fork: false,
  model: 'openai/gpt-6.2-sol',
});
return judge.response;
```

> **Agents act without asking.** If you give them tools that run commands or edit files, they use them. To review each one, set `approval: 'ask'` and [attach a handler](https://texra.ai/api/durable-protocol#approvals-commands-and-resume-in-code).

## What you get

- **It continues after a crash.** Every step is saved in SQLite. [Resume a run, or fork it](https://texra.ai/api/durable-protocol) to try another route.
- **It reads only the answer.** Results stay in the script, so a hundred calls do not fill the conversation.
- **It is built on [Effect](https://effect.website).** Run agents side by side, set a deadline and handle each failure by name. The compiler tells you which ones you missed.
- **It takes your tools.** [A tool](https://texra.ai/api/plugins-and-codemode) is one function with a typed input. Local MCP servers work too: list them in `mcp.json` in `storageDir`.
- **It shows its work.** [Follow every agent live](https://texra.ai/api/views-and-transcripts) from a browser, an editor or a terminal.
- **It tests without a key.** Answer the model requests from a script. [Fifteen examples](https://github.com/LionSR/TeXRA/tree/main/packages/harness/example) do.

[TeXRA](https://texra.ai)'s desktop app, VS Code extension and terminal are all built on it.

## Good to know

- It is version 0.x, so the API and the stored format can still change.
- It needs Node.js 22.22.2 or later in 22.x, or 24.15 or later.
- Under Bun 1.4 or later, install `@effect/sql-sqlite-bun` and pass `nodePlatform` the `store` from `@texra-ai/worldline/bun`. In a Cloudflare Durable Object, install `@effect/sql-sqlite-do` and pass the one from `@texra-ai/worldline/cloudflare`: commands and the `script` tool do not run there. [Two examples](https://github.com/LionSR/TeXRA/tree/main/packages/harness/example) show both, and how to check a store of your own.
- One process can have a project open at a time.
- A session is saved only when you open it with `persistent: true`. Without it, runs stay in memory and end with your program.
- It keeps its data in `storageDir` and leaves your other files alone.
- API keys come from the environment or a `.env` file in your project. They are kept out of the environment of the commands agents run, but an agent with shell or file tools can read the `.env` itself.

What survives a crash, exactly: the [protocol specification](./docs/spec.md).

## Help

Open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues) or write to [contact@texra.ai](mailto:contact@texra.ai).

Licensed under [Apache-2.0](./LICENSE.txt).
