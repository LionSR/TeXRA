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

<FeatureCard title="Your subscriptions, in one place." text="Your ChatGPT and Grok plans, your API keys, and your own Codex, Claude Code and Antigravity." link="/guide/models" more="Connect a plan" :view="{ zoom: 1.7, x: -0.05, y: -0.2 }">
<template #aside><MakerLogos /></template>
<AppShot name="agents" :beats="4" :height="600" alt="The app's welcome page with ChatGPT, Grok, Kimi Code and GLM subscriptions connected, and Codex, Claude Code and Antigravity turned on." />
</FeatureCard>

<FeatureCard flip title="On the same problem." text="GPT proves, Grok refutes, Claude Code computes. Then they read each other's work." link="/guide/agents" more="Put them to work" :view="{ zoom: 2.1, x: 0.2, y: 0.1 }">
<AppShot name="script" :beats="4" alt="One conjecture in the app: GPT tries to prove it, Grok to refute it, Claude Code tests small cases, and Grok finds the gap in GPT's proof." />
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

<section class="lead name">

<svg viewBox="0 0 64 46" aria-hidden="true"><circle cx="32" cy="17" r="13.5" fill="#f2b34c" /><path d="M4 14C6 36 18 44 32 44S58 36 60 14C54 28 44 35 32 35S10 28 4 14z" fill="#f3eaf5" /></svg>

<h2>Tex, the craft. Ra, the sun.</h2>

Every night, the Egyptian sun god Ra sailed through the dark. He did not sail alone. [About the name](/guide/#the-name)

</section>

<section class="lead made">

<FloatingWork>
  <h2>What will you open?</h2>
  <p>All of this was <a href="/work-using-texra">made with TeXRA</a>. Find an open problem on <a href="https://delphi.science">Delphi.science</a>.</p>
  <p><a class="start" :href="DESKTOP_RELEASE.macDmg.href">{{ DESKTOP_RELEASE.macDmg.label }}</a></p>
  <p>Questions? <a href="mailto:contact@texra.ai">contact@texra.ai</a></p>
</FloatingWork>

</section>
