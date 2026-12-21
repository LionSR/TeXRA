---
layout: home
title: 'TeXRA: open a new research direction with many models'
titleTemplate: false
---

<script setup>
import FeatureCard from './.vitepress/components/FeatureCard.vue';
import MakerLogos from './.vitepress/components/MakerLogos.vue';
import FloatingWork from './.vitepress/components/FloatingWork.vue';
import { DESKTOP_RELEASE } from './.vitepress/downloads.js';
</script>

<LandingHero />

<section class="lead">
  <h2>The hardest problems need a society.</h2>
  <p>OpenAI reports <a href="https://www.cnbc.com/2026/09/09/openai-navier-stokes-math-problem-solved.html">10,000 agents on Navier–Stokes</a>. Build your own, from every model.</p>
</section>

<div class="cards">

<FeatureCard title="It writes its own team." text="Recursive collective intelligence: an agent starts agents, and each of them can do the same." link="/guide/agents#scripts" more="How scripts work" :view="{ zoom: 2.1, x: 0.2, y: 0.1 }">
<AppShot name="script" :beats="4" alt="The app running a script that starts three independent proofs, then has another model look for gaps." />
</FeatureCard>

<FeatureCard flip title="Use every agent you have." text="Codex, Claude Code and Antigravity, in one team with every model." link="/guide/agents#coding-agents" more="Connect an agent" :view="{ zoom: 1.7, x: -0.05, y: -0.2 }">
<template #aside><MakerLogos /></template>
<AppShot name="agents" :beats="4" :height="600" alt="The app's welcome page with models from five providers connected and Codex, Claude Code and Antigravity turned on." />
</FeatureCard>

<FeatureCard title="Less slop. More theory." text="Agents refactor and tidy up: merge, shorten, delete. Lean checks that every result still holds." link="https://arxiv.org/abs/2607.07857" more="How agents did this for TNLean" :view="{ zoom: 2.4, x: -0.62, y: 0.05 }">
<AppShot name="tidy" :beats="5" alt="The app after tidying a paper: from 61 pages to 23 and from 48 lemmas to 19, with every result rechecked in Lean." />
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

<style>
.VPHome section {
  max-width: 1080px;
  margin: 0 auto;
  padding: 3.5rem 1.5rem 0;
}
.VPHome section h2 {
  margin: 0 0 0.75rem;
  padding: 0;
  border: 0;
  font-size: 1.5rem;
  font-weight: 550;
  line-height: 1.3;
}
.VPHome section p {
  max-width: 44rem;
  margin: 0;
  line-height: 1.65;
  color: var(--vp-c-text-2);
}
.VPHome .lead {
  padding-top: 6rem;
  text-align: center;
}
.VPHome .lead h2 {
  font-size: clamp(1.8rem, 4vw, 2.6rem);
  letter-spacing: -0.02em;
}
.VPHome .lead p {
  margin: 0 auto;
  font-size: 1.1rem;
}
.VPHome .cards {
  display: grid;
  gap: 2rem;
  max-width: 1128px;
  margin: 0 auto;
  padding: 3rem 1.5rem 1.5rem;
}
.VPHome .cards section {
  max-width: none;
  margin: 0;
  padding: 14px;
}
.VPHome .cards section p {
  max-width: none;
}
.VPHome .made {
  width: 100vw;
  max-width: none;
  margin-left: calc(50% - 50vw);
  padding-bottom: 5rem;
  overflow: hidden;
}
.VPHome .start {
  display: inline-block;
  padding: 0.7rem 1.5rem;
  font-weight: 600;
  color: var(--vp-c-bg);
  text-decoration: none;
  background: var(--vp-c-text-1);
  border-radius: 999px;
}
.VPHome .lead p + p {
  margin-top: 1rem;
  font-size: 0.95rem;
}
</style>
