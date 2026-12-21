---
layout: home
title: 'TeXRA: open a new research direction with any model'
titleTemplate: false
---

<LandingHero />

<section>
  <h2>From one problem to a direction</h2>
  <ul class="work-list">
    <li><strong>Work toward a goal</strong><span>Approve a plan, and the assistant <a href="/guide/agents#goals">works in rounds</a> until the goal is met, it needs you, or it reaches your <a href="/guide/agents#spending-limits">spending limit</a>.</span></li>
    <li><strong>Check each claim</strong><span>When it says the goal is met, a second agent that did not do the work checks every requirement. What fails goes back for another round.</span></li>
    <li><strong>Cover every case</strong><span>Scripts run agents in parallel over a list of problems, files or parameters, and collect the results as data.</span></li>
    <li><strong>Keep the record</strong><span>Every task is saved. Resume it after a crash, or fork it to try another route.</span></li>
    <li><strong>Any model</strong><span>Use an API key or a subscription you already have, and <a href="/guide/models">choose a model for each task</a>.</span></li>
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

<section>
  <h2>Build on the same runtime</h2>
  <p><a href="/worldline">Worldline</a> is the library under TeXRA. Write long agent work as a program, record each step, and resume or fork it later.</p>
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
