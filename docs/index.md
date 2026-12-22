---
layout: home
title: 'TeXRA: open a new research direction'
titleTemplate: false
---

<script setup>
import FeatureCard from './.vitepress/components/FeatureCard.vue';
import MakerLogos from './.vitepress/components/MakerLogos.vue';
import FloatingWork from './.vitepress/components/FloatingWork.vue';
import { DESKTOP_RELEASE } from './.vitepress/downloads.js';
</script>

<LandingHero />

<div class="cards">

<FeatureCard title="It tries to prove itself wrong." text="Three attempts that cannot see each other, then a different model looks for the gap." link="/guide/agents#scripts" more="How scripts work" :view="{ zoom: 2.1, x: 0.2, y: 0.1 }">
<AppShot name="script" :beats="4" alt="The app running a script that starts three independent proofs, then has another model look for gaps." />
</FeatureCard>

<FeatureCard flip title="Bring what you already pay for." text="A ChatGPT or Grok plan, your API keys, and your own Codex, Claude Code or Antigravity." link="/guide/agents#coding-agents" more="Connect an agent" :view="{ zoom: 1.7, x: -0.05, y: -0.2 }">
<template #aside><MakerLogos /></template>
<AppShot name="agents" :beats="4" :height="600" alt="The app's welcome page with models from five providers connected and Codex, Claude Code and Antigravity turned on." />
</FeatureCard>

<FeatureCard title="Less slop. More theory." text="Agents refactor and tidy up: merge, shorten, delete. Lean checks that every result still holds." link="https://arxiv.org/abs/2607.07857" more="How agents did this for TNLean" :view="{ zoom: 2.4, x: -0.62, y: 0.05 }">
<AppShot name="tidy" :beats="5" alt="The app after tidying a paper: from 61 pages to 23 and from 48 lemmas to 19, with every result rechecked in Lean." />
</FeatureCard>

<FeatureCard flip title="Build your own." text="TeXRA runs on Worldline, a TypeScript library for agent work that outlives a crash." link="/worldline" more="See the SDK" :view="{ zoom: 1.9, x: 0.3, y: -0.1 }">
<div class="sheet">

```ts
const program = Effect.gen(function* () {
  const run = yield* session.start({
    system: 'You are a mathematician. Check your work.',
    tools: ['script'],
    instruction: 'Is n² + n + 41 always prime?',
    model: 'anthropic/claude-sonnet-5-6',
  });
  return yield* run.result;
});
```

</div>
</FeatureCard>

</div>

<section class="lead made">

<FloatingWork>
  <h2>What will you open?</h2>
  <p>All of this was <a href="/work-using-texra">made with TeXRA</a>. Find an open problem on <a href="https://delphi.science">Delphi.science</a>.</p>
  <p><a class="start" :href="DESKTOP_RELEASE.macDmg.href">{{ DESKTOP_RELEASE.macDmg.label }}</a></p>
  <p>Questions? <a href="mailto:contact@texra.ai">contact@texra.ai</a></p>
</FloatingWork>

</section>
