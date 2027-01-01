---
layout: home
title: 'Worldline: write long agent work as a program'
titleTemplate: false
description: A TypeScript library for long agent work. Every step is saved, so a run can resume after a crash or be forked.
---

<script setup>
import FeatureCard from './.vitepress/components/FeatureCard.vue';
import InstallLine from './.vitepress/components/InstallLine.vue';
import SdkHero from './.vitepress/components/SdkHero.vue';
</script>

<SdkHero>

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

<template #script>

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

</template>
</SdkHero>

<div class="cards">

<FeatureCard title="It reads only the answer." text="Results stay in the script, so a hundred calls do not fill the conversation." link="/api/plugins-and-codemode#codemode-script-and-tool-discovery" more="How scripts work" :view="{ zoom: 1.7, x: -0.05, y: -0.2 }">
<div class="sheet pad"><ContextFigure /></div>
</FeatureCard>

<FeatureCard flip title="Built on Effect." text="Run agents side by side, set a deadline and handle each failure by name. The compiler tells you which ones you missed." link="https://effect.website" more="What Effect is" :view="{ zoom: 2.4, x: -0.62, y: 0.05 }">
<div class="sheet">

```ts
const answers = Effect.forEach(questions, ask, {
  // Eight agents at once.
  concurrency: 8,
}).pipe(
  Effect.timeout('1 hour'),
  Effect.catchTag('LaunchRefused', (error) =>
    // The model is unknown, or has no key.
    Effect.logError(error.message),
  ),
);
```

</div>
</FeatureCard>

<FeatureCard title="It runs TeXRA." text="The desktop app, the VS Code extension and the terminal are all built on it." link="/" more="See TeXRA" :view="{ zoom: 1.9, x: 0.3, y: -0.1 }">
<AppShot name="script" :beats="4" alt="The TeXRA app running a script: GPT tries to prove a conjecture, Grok to refute it, and Grok then finds the gap in GPT's proof." />
</FeatureCard>

</div>

<section class="lead">

## Make it yours.

<ul class="links">
<li><a href="/api/plugins-and-codemode#writing-custom-tools-definetool">Add a tool</a>One function with a typed input.</li>
<li><a href="/api/durable-protocol#approvals-commands-and-resume-in-code">Ask a person</a>Answer a run's questions from your own code or window.</li>
<li><a href="/api/views-and-transcripts">Show it live</a>Follow every agent from a browser.</li>
<li><a href="https://github.com/LionSR/TeXRA/tree/main/packages/harness/example">Copy an example</a>Fifteen programs, no key needed.</li>
</ul>

<InstallLine command="npm install @texra-ai/worldline effect" />

<p class="catch">It is version 0.x, so the API and the stored format can still change. It needs Node.js 22.22.2 or later in 22.x, or 24.15 or later. Questions? <a href="mailto:contact@texra.ai">contact@texra.ai</a></p>

</section>
