---
title: Worldline
description: The agent runtime under TeXRA, as a TypeScript library. Write long agent work as a program, record each step, and resume or fork it, with many models.
---

# Worldline

Worldline is the agent runtime under TeXRA, published as a TypeScript library.

Give an agent a script instead of a list of tools, and it can run a whole research
program: start agents on many models, compare what they find, and build on it. Those
agents can do the same.

```bash
npm install @texra-ai/worldline @texra-ai/llm effect @effect/platform-node @effect/sql-sqlite-node
```

[Source](https://github.com/LionSR/TeXRA/tree/main/packages/harness) ·
[API reference](/api/harness/) ·
[Examples](https://github.com/LionSR/TeXRA/tree/main/packages/harness/example)

## One script, not a hundred tool calls

An agent usually calls one tool, reads the whole result, and calls the next. Every
result stays in the conversation and is sent again with each request.

Give a Worldline agent `script`, and that is the only tool the model is sent. It writes JavaScript that calls
the other tools and agents, with loops, conditions and `Promise.all`. What they read
and return stays in the script. Only what the script returns or logs goes back to the
model, so you do not pay for every intermediate result again on each request.

This script tries each problem in a fresh agent, then has another agent, which did
not do the work, check the result:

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

Each claim names one requirement, a check that someone else can run again, and what
it showed. A claim the judge could not check is marked `unverified`, and
the problem does not count as solved. To mix models, give `self` a `model`, such as `google/gemini-4-neon`.

## Agents that can study their own work

Every run, tool call and model call is a row in SQLite, and an agent can query it
from a script. This one asks which models finished their work, and at what cost:

```js
return await tools.executions({
  path: '/executions',
  action: 'query',
  sql: `SELECT model, outcome, COUNT(*) AS runs, SUM(cost) AS cost
        FROM runs GROUP BY model, outcome`,
});
```

- **They edit their own context.** An agent can replace old messages with a short
  note. The full record stays in the database.
- **They keep what works.** An agent can save a script as a program, and later runs
  in the project can start it by name.

## Made of plugins

Files, the shell, the web, memory, goals and scripts are all plugins. Use the ones
you want, replace the ones you don't, or [write your own](/api/plugins-and-codemode)
with one typed function. Any model that [`@texra-ai/llm`](/api/model-layer) reaches
will run them. The TeXRA desktop app, VS Code extension and terminal are built this
way.

## Every step is kept

Each step is saved before the next one uses it. After a crash, a run continues without
repeating finished work, and you can fork any finished turn to try another route.
[The durable protocol](/api/durable-protocol) says exactly what is kept, and what is
reported as unknown.

## Put it in your app

```ts
import { Effect, Stream } from 'effect';
import { responseText, Sessions } from '@texra-ai/worldline';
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
    tools: ['read_file', 'grep'],
    instruction: 'What does notes.md assume without proof?',
    model: 'anthropic/claude-sonnet-5-5',
  });
  yield* Stream.runForEach(run.events.pipe(responseText), (text) =>
    Effect.sync(() => process.stdout.write(text)),
  );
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

Set the provider's key in the environment, here `ANTHROPIC_API_KEY`. Commands and edits run without asking
unless you set `approval: 'ask'` and attach a handler. A browser interface can
[read the same session](/api/views-and-transcripts) live.

If you only need model calls, use [`@texra-ai/llm`](/api/model-layer) alone.

## Before you start

- Node.js 22.22.2 or later in 22.x, or 24.15 or later. ES modules only.
- The API is written in [Effect](https://effect.website) 4.
- One process at a time can open a project's store.
- Both packages are 0.x: the API and the stored format can change between minor
  versions.
- License: Apache 2.0.
