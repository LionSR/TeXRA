---
layout: home
title: 'TeXRA: open a new research direction with many models'
titleTemplate: false
---

<LandingHero />

<section class="script">
<div>

## Research as a program

An agent writes a script. The script starts more agents, on any [model](/guide/models), and each can write its own.

Only the answer comes back. The context stays small, and tokens go to the problem.

[Scripts](/guide/agents#scripts) · [Worldline SDK](/worldline)

</div>

```js
const models = [
  'anthropic/claude-opus-5-5',
  'openai/gpt-6.2-sol',
  'google/gemini-4-carbon',
];

const reviews = await Promise.all(
  models.map((model) =>
    self('Find the gap in Lemma B.3.', { model, fork: false }),
  ),
);
const gaps = reviews.map(({ response }) => response).join('\n\n');

const repair = await self(`Repair the proof:\n${gaps}`);
return repair.response;
```

</section>

<section class="points">
  <div><h3>Checked</h3><p>When an agent claims <a href="/guide/agents#goals">a goal</a> is met, another one checks every requirement.</p></div>
  <div><h3>Cumulative</h3><p>Notes and <a href="/guide/customizing#your-own-programs">programs</a> from one task are there for the next.</p></div>
  <div><h3>On the record</h3><p>Every task is saved. Resume it, inspect it, or fork it.</p></div>
</section>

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
  font-weight: 650;
  line-height: 1.3;
}
.VPHome section p {
  max-width: 44rem;
  margin: 0;
  line-height: 1.65;
  color: var(--vp-c-text-2);
}
.VPHome .script {
  display: grid;
  grid-template-columns: 1fr 1.6fr;
  gap: 1.5rem;
}
.VPHome .script > * {
  min-width: 0;
}
.VPHome .script div[class*='language-'] {
  margin: 0;
}
.VPHome .script p + p {
  margin-top: 1rem;
}
.VPHome .points {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 2rem;
}
.VPHome .points h3 {
  margin: 0 0 0.4rem;
  font-size: 1.05rem;
  font-weight: 650;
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
  .VPHome .script,
  .VPHome .points {
    grid-template-columns: minmax(0, 1fr);
  }
  .VPHome .work-list li {
    grid-template-columns: 1fr;
  }
}
</style>
