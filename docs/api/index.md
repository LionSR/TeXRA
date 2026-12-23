# Get started

Run your first agent in about two minutes.

## 1. Install

```bash
npm install @texra-ai/worldline effect
export ANTHROPIC_API_KEY=...
export OPENAI_API_KEY=...
```

You need Node.js 22.22.2 or later in 22.x, or 24.15 or later, and `"type": "module"` in your `package.json`. It also runs on [Bun and Cloudflare](./runtimes).

## 2. Save this as `start.ts`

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

## 3. Run it

```bash
node start.ts
```

The agent writes a script that starts more agents:

<AppShot name="script" :beats="4" alt="An agent running a script that starts three independent proofs, then has another model look for gaps." />

Every step is saved in `./.agents`.

::: warning
Agents run commands and edit files without asking, if you give them those tools. To review each one, set `approval: 'ask'` and [attach a handler](./durable-protocol#approvals-commands-and-resume-in-code).
:::

## 4. Make it yours

- [Give agents your own tool](./plugins-and-codemode#writing-custom-tools-definetool)
- [Ask before they act](./durable-protocol#approvals-commands-and-resume-in-code)
- [Continue a run, or fork it](./durable-protocol)
- [Show them live](./views-and-transcripts)
- [Copy one of fifteen programs](https://github.com/LionSR/TeXRA/tree/main/packages/harness/example), no key needed

This is version 0.x, so the API can still change. Questions? Open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues) or write to [contact@texra.ai](mailto:contact@texra.ai).
