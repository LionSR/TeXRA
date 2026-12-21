---
layout: home
title: 'TeXRA: open a new research direction with many models'
titleTemplate: false
---

<LandingHero />

<section>
  <h2>The hardest problems need a society</h2>
  <p>OpenAI says <a href="https://www.cnbc.com/2026/09/09/openai-navier-stokes-math-problem-solved.html">its Navier–Stokes proof</a> took about 10,000 agents and 88 hours. That is where hard research is going, and it should not belong to one lab or one model. GPT is the best at math. Gemini is the best writer. TeXRA puts them all to work together: in groups that form groups of their own, sharing notes, sending each other results and checking each other.</p>
  <div class="points">
    <div><h3>Every release makes you stronger</h3><p>A better <a href="/guide/models">model</a> is a new member of your team, not a reason to start over. Your notes, programs and results stay.</p></div>
    <div><h3>Nothing is taken on trust</h3><p>When an agent claims <a href="/guide/agents#goals">a goal</a> is met, one that did not do the work checks each requirement. What fails goes back for another round.</p></div>
    <div><h3>The work compounds</h3><p>Agents write notes and <a href="/guide/customizing#your-own-programs">programs</a> that the next task starts from. Every task is saved, ready to resume, inspect or fork.</p></div>
  </div>
</section>

<section class="script">
<div>

## The society writes itself

No roles to configure and no workflow to draw. An agent writes the team as a program, made for the problem in front of it. Every agent it starts can do the same, and that is how one becomes a thousand.

A hundred steps can run inside one script, and only the answer comes back. The context stays clear, and your tokens go to the problem.

[How scripts work](/guide/agents#scripts) · [Worldline, the runtime](/worldline)

</div>

```js
// Three independent attempts at the proof.
await Promise.all(
  [1, 2, 3].map((n) =>
    self(`Prove Lemma B.3. Write it to proof${n}.tex.`, {
      model: 'openai/gpt-6.2-sol',
      fork: false,
    }),
  ),
);

// Another model looks for gaps.
const review = await self(
  'Find the gaps in proof1.tex, proof2.tex and proof3.tex.',
  { model: 'anthropic/claude-opus-5-5', fork: false },
);

// A third writes up what holds.
const draft = await self(
  `Write the best proof into appendixB.tex.\n${review.response}`,
  { model: 'google/gemini-4-carbon', fork: false },
);
return draft.response;
```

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
  margin-top: 2rem;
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
