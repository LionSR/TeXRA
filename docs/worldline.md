---
title: Worldline
description: The TypeScript runtime for agents that write programs. Built for recursive collective intelligence, with many models.
---

# Worldline

The TypeScript runtime for agents that write programs. It runs TeXRA.

```bash
npm install @texra-ai/worldline @texra-ai/llm effect @effect/platform-node @effect/sql-sqlite-node
```

## The agent writes the program

With `script`, the model is sent one tool. Everything else, including other agents,
is a function it can call. Here each problem gets a fresh agent, and a second agent
checks the result:

```js
const { judge } = await import('builtIn:goal');
const problems = ['problems/01.md', 'problems/02.md', 'problems/03.md'];

return await Promise.all(
  problems.map(async (file) => {
    const objective = `Solve ${file} and write the solution beside it.`;
    const work = await self(objective, { fork: false });
    const { claims } = await judge(objective, {
      report: work.response,
    });
    const solved = claims.every(({ status }) => status === 'verified');
    return { file, solved, claims };
  }),
);
```

Results stay in the script, and only what it returns or logs enters the model's
context. Each agent can run on a different model and write scripts of its own.

## It can study its own work

Every run, tool call and model call is a row the agent can query:

```js
return await tools.executions({
  path: '/executions',
  action: 'query',
  sql: 'SELECT model, outcome, SUM(cost) FROM runs GROUP BY model, outcome',
});
```

It can also shorten its own context, and save a script as a program for later runs.

## You own the rest

- **Plugins.** Files, shell, web, memory and goals are plugins. Swap them, or
  [write your own](/api/plugins-and-codemode).
- **Models.** Use any model that [`@texra-ai/llm`](/api/model-layer) reaches.
- **Durable runs.** Steps are saved as they happen. [Resume after a crash](/api/durable-protocol),
  or fork any finished turn.
- **Live views.** A browser can [read the session](/api/views-and-transcripts) as it
  runs.

## Start

```ts
import { Effect } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';

const platform = nodePlatform({
  storageDir: './.agent-storage',
  workspaceDir: process.cwd(),
});

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots, { persistent: true });
  const run = yield* session.start({
    label: 'reader',
    system: 'Read closely. Quote the line behind every claim.',
    tools: ['script', 'read_file', 'grep'],
    instruction: 'What does notes.md assume without proof?',
    model: 'anthropic/claude-sonnet-5-5',
  });
  return yield* run.result;
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: { name: 'Example App', id: 'example-app' },
    }),
  ),
);

const end = await Effect.runPromise(program);
console.log(end.outcome);
```

Set the provider's key, here `ANTHROPIC_API_KEY`. Commands and edits run without
asking unless you set `approval: 'ask'` and attach a handler.

Worldline needs Node.js 22.22.2 or later in 22.x, or 24.15 or later, and uses
[Effect](https://effect.website) 4. It is 0.x, so the API and stored format can still
change. One process at a time can open a project's store.

[API reference](/api/harness/) ·
[Examples](https://github.com/LionSR/TeXRA/tree/main/packages/harness/example) ·
[Source](https://github.com/LionSR/TeXRA/tree/main/packages/harness) (Apache 2.0)
