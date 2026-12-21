---
layout: home
title: 'TeXRA: open a new research direction with many models'
titleTemplate: false
---

<LandingHero />

<section class="script">
<div>

## One script instead of a hundred tool calls

An agent writes a short program that starts other agents, runs them in parallel and works through what they return. The files they read and the steps they take stay out of its conversation. It reads only the result, so it spends no tokens rereading every step.

Any of these agents can write a script of its own.

[Scripts in TeXRA](/guide/agents#scripts) · [Use the runtime](/worldline)

</div>

```js
// Three models check every lemma. Only the gaps come back.
const lemmas = ['B.1', 'B.2', 'B.3', 'B.4', 'B.5'];
const models = [
  'anthropic/claude-opus-5-5',
  'openai/gpt-6.2-sol',
  'google/gemini-4-carbon',
];
const schema = {
  type: 'object',
  properties: {
    complete: { type: 'boolean' },
    gap: { type: 'string' },
  },
  required: ['complete', 'gap'],
};

const checks = await Promise.all(
  lemmas.flatMap((lemma) =>
    models.map(async (model) => {
      const { structured } = await self(
        `Check the proof of Lemma ${lemma} in appendixB.tex.`,
        { fork: false, model, schema },
      );
      return { lemma, model, ...structured };
    }),
  ),
);
return checks.filter(({ complete }) => !complete);
```

</section>

<section>
  <h2>Recursive collective intelligence</h2>
  <ul class="work-list">
    <li><strong>Many models</strong><span>Claude, GPT, Gemini, Grok, DeepSeek and others can work on one problem. Each agent can run <a href="/guide/models">on a different model</a>, with an API key or a subscription you already have.</span></li>
    <li><strong>They check each other</strong><span><a href="/guide/agents#goals">A goal</a> is worked on in rounds. When it is claimed to be met, an agent that did not do the work checks every requirement, and what fails goes back.</span></li>
    <li><strong>Each task builds on the last</strong><span>Agents keep notes and <a href="/guide/customizing#your-own-programs">write their own programs</a>. Later tasks in the project can read and run them.</span></li>
    <li><strong>You keep the record</strong><span>Every task is saved. Resume it after a crash, or fork it to try another route.</span></li>
  </ul>
</section>

<section>
  <h2>Work produced with TeXRA</h2>
  <ul class="work-list">
    <li><a href="https://github.com/LionSR/TNLean">TNLean</a><span>Tensor-network theory in Lean 4, with a <a href="https://arxiv.org/abs/2607.07857">paper</a></span></li>
    <li><a href="https://github.com/LionSR/QICLean">QICLean</a><span>Quantum information and channels in Lean 4</span></li>
    <li><a href="https://arxiv.org/abs/2510.20728">Co-Designing Quantum Codes</a><span>Transversal diagonal gates, found with multi-agent systems</span></li>
  </ul>
  <p><a href="/work-using-texra">See all papers and projects</a></p>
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
  .VPHome .script {
    grid-template-columns: minmax(0, 1fr);
  }
  .VPHome .work-list li {
    grid-template-columns: 1fr;
  }
}
</style>
