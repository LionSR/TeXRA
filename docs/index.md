---
layout: home
title: 'TeXRA: open a new research direction with many models'
titleTemplate: false
---

<LandingHero />

<section>
  <h2>Recursive collective intelligence</h2>
  <p>No model is best at everything, and the best one for a job keeps changing. Right now we use GPT for math and Gemini for writing. In TeXRA they work on the same problem. Each takes the part it is good at and can split it further.</p>
  <CollectiveFigure />
  <div class="points">
    <div><h3>New models join the team</h3><p>When a better <a href="/guide/models">model</a> comes out, give it the part it does best. Your notes, programs and results stay.</p></div>
    <div><h3>Another agent checks</h3><p>When an agent claims <a href="/guide/agents#goals">a goal</a> is met, one that did not do the work checks each requirement. What fails goes back for another round.</p></div>
    <div><h3>Each task adds to the next</h3><p>Agents keep notes and write <a href="/guide/customizing#your-own-programs">programs</a> that later tasks can use. Every task is saved, so you can resume, inspect or fork it.</p></div>
  </div>
</section>

<section class="script">
<div>

## The team is a program

You do not have to design the team. An agent writes it as a script for the problem in front of it: who does what, on which model, and what happens to the results. Each agent it starts can write a script of its own.

What they read stays in the script, and only the answer returns to the conversation. Long work does not fill the context, and you do not pay to send every step again.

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
