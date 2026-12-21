---
layout: home
title: 'TeXRA: open a new research direction with many models'
titleTemplate: false
---

<script setup>
import FeatureCard from './.vitepress/components/FeatureCard.vue';
</script>

<LandingHero />

<section class="lead">
  <h2>The hardest problems need a society.</h2>
  <p>OpenAI reports <a href="https://www.cnbc.com/2026/09/09/openai-navier-stokes-math-problem-solved.html">10,000 agents on Navier–Stokes</a>. Build your own, from every model.</p>
</section>

<div class="cards">

<FeatureCard title="It writes its own team." text="An agent writes a script that starts other agents. Each of them can do the same." link="/guide/agents#scripts" more="How scripts work" :view="{ zoom: 2.1, x: 0.2, y: 0.1 }">
<AppShot name="script" :beats="4" alt="The app running a script that starts three independent proofs, then has another model look for gaps." />
</FeatureCard>

<FeatureCard flip title="Use every agent you have." text="Codex, Claude Code and Antigravity join the same team, next to models from ten providers." link="/guide/agents#coding-agents" more="Connect an agent" :view="{ zoom: 1.7, x: -0.05, y: -0.2 }">
<AppShot name="agents" :beats="5" alt="The app on one task where Codex writes a simulation, Claude Code reviews it, Kimi estimates the result and Antigravity plots it." />
</FeatureCard>

<FeatureCard title="Nothing is taken on trust." text="An agent that did not do the work checks every claim, and sends back what fails." link="/guide/agents#goals" more="How goals work" :view="{ zoom: 2.4, x: -0.62, y: 0.05 }">
<AppShot name="goal" :beats="5" alt="The app after a goal of two rounds. The judge failed two requirements in round 1 and verified all of them in round 2." />
</FeatureCard>

</div>

<section>
  <h2>Made with TeXRA</h2>
  <ul class="work-list">
    <li><a href="https://github.com/LionSR/TNLean">TNLean</a><span>Tensor-network theory in Lean 4, with a <a href="https://arxiv.org/abs/2607.07857">paper</a></span></li>
    <li><a href="https://sirui-lu.com/gaussianx/">gaussianx</a><span>Quantum many-body physics with Gaussian and non-Gaussian states, in JAX</span></li>
    <li><a href="https://arxiv.org/abs/2510.20728">Co-Designing Quantum Codes</a><span>Transversal diagonal gates, found with multi-agent systems</span></li>
  </ul>
  <p><a href="/work-using-texra">All papers and projects</a> · Find open problems and share results on <a href="https://delphi.science">Delphi.science</a></p>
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
.VPHome .work-list {
  margin: 0 0 1.25rem;
  padding: 0;
  list-style: none;
}
.VPHome .work-list li {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 0.25rem 1.5rem;
  margin: 0;
  padding: 0.9rem 0;
  border-bottom: 1px solid var(--vp-c-divider);
}
.work-list li > span {
  color: var(--vp-c-text-2);
}
@media (max-width: 768px) {
  .VPHome .work-list li {
    grid-template-columns: 1fr;
  }
}
</style>
