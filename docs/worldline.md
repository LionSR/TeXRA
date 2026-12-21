---
title: Worldline
description: The TypeScript runtime for societies of agents. Built for recursive collective intelligence, with many models.
---

# Worldline

The TypeScript runtime for societies of agents. It runs TeXRA.

Worldline gives an agent a programming language, not a list of tools. It writes the team
it needs as a script, picks the best model for each part, and every agent it starts can
do the same. Agents message each other, share files and notes, and check each other. Every
step is saved as it happens.

We have run 1,010 agents in one task, up to 200 at once, in an offline test with a
simulated model.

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

<ContextFigure />

Calling tools one at a time fills the conversation, and each request sends every earlier
result again. A script keeps the results and returns only the answer. Each agent it
starts can run on a different model and write scripts of its own, at any depth.

## It can study its own work

Every run, tool call and model call is a row the agent can query. This asks what each
model finished, and what it cost:

```js
return await tools.executions({
  path: '/executions',
  action: 'query',
  sql: 'SELECT model, outcome, SUM(cost) FROM runs GROUP BY model, outcome',
});
```

It can also replace old messages in its context with a short note, while the full record
stays in the database. A script that works can be saved as a program, and later runs in
the project start it by name.

## Resume it or branch it

<RunFigure />

Model answers, tool results and child agents are saved in one SQLite file. After a
crash, a run continues without repeating finished work. Fork a finished turn to try
another approach, and the original stays as it was.
[The durable protocol](/api/durable-protocol) says exactly what is kept.

## You own the rest

- **Plugins.** Files, shell, web, memory and goals are plugins. Swap them, or
  [write your own](/api/plugins-and-codemode).
- **Models.** Use any model that [`@texra-ai/llm`](/api/model-layer) reaches.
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
    model: 'anthropic/claude-sonnet-5-6',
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
