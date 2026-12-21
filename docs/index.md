---
layout: home
title: 'TeXRA: an AI theorist for the problem you care about'
titleTemplate: false
---

<LandingHero />

<section class="trust-row">
  <div class="trust-card">
    <h2>Checks its own work</h2>
    <p>Algebra runs in Wolfram or Python, proofs compile in Lean 4, and papers compile in LaTeX. You see each check and its output, along with the claim.</p>
  </div>
  <div class="trust-card">
    <h2>Stays on long problems</h2>
    <p>Helper agents work in parallel. On macOS and Linux, tasks keep running after you close the window. A goal finishes only after a separate check of its claims.</p>
  </div>
  <div class="trust-card">
    <h2>Runs on your terms</h2>
    <p>Bring an API key or a ChatGPT, Grok, Kimi Code or GLM subscription. There is no TeXRA account, and the code is Apache 2.0.</p>
  </div>
</section>

<section>
  <h2>Ask in plain words</h2>
  <div class="cases-grid">
    <div class="case-card">
      <h3>“Find the steady state of this driven spin chain, and check it numerically.”</h3>
      <p>TeXRA solves the small cases in Wolfram, compares them with exact diagonalization, and writes up the derivation.</p>
    </div>
    <div class="case-card">
      <h3>“Formalize Lemma 4 in Lean.”</h3>
      <p>It searches Mathlib, works against the live proof state, and reports any error, <code>sorry</code> or new axiom that remains.</p>
    </div>
    <div class="case-card">
      <h3>“Answer the referee and show me what changed.”</h3>
      <p>It edits the LaTeX in place, compiles the paper, and gives you a <code>latexdiff</code> PDF.</p>
    </div>
    <div class="case-card">
      <h3>“Which of my projects needs me today?”</h3>
      <p><a href="/guide/desktop#layout-and-projects">Bot</a> looks across your open projects in the desktop app, and can start or continue a task. You can also reach it from Slack.</p>
    </div>
  </div>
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

<section class="faq-section">
  <h2>Common questions</h2>

  <details>
    <summary>Which models can I use?</summary>
    <p>Anthropic Claude, OpenAI, Google Gemini, DeepSeek, xAI Grok, Moonshot Kimi, Qwen, GLM, MiniMax and Meta Muse, with an API key or a ChatGPT, Grok, Kimi Code or GLM subscription. Helper agents can each use a different model. See <a href="/guide/models">Models</a>.</p>
  </details>

  <details>
    <summary>Will it change my files without asking?</summary>
    <p>By default, yes: it edits files and runs commands without stopping for approval. Set <strong>Settings → General → Approval</strong> to <strong>Ask</strong> to review each one first. Every edit is shown as a diff either way.</p>
  </details>

  <details>
    <summary>Does it work with Overleaf?</summary>
    <p>Yes, via Git sync. See the <a href="/guide/working-with-overleaf">Overleaf guide</a>.</p>
  </details>

  <details>
    <summary>What do I need for Lean 4?</summary>
    <p>Install elan so that <code>lake</code> is on your PATH, and open a Lake project. TeXRA starts its own Lean server in every app. See <a href="/guide/lean">Lean 4 proofs</a>.</p>
  </details>

  <details>
    <summary>Where does my data go?</summary>
    <p>Model requests go from your computer straight to the provider you choose. If you connect Slack, its messages and files pass through TeXRA Cloud. TeXRA also collects anonymous usage metadata, without prompts or documents, which you can <a href="/guide/configuration#usage-logging">turn off</a>.</p>
  </details>
  <details>
    <summary>Can I teach it my conventions?</summary>
    <p>Yes. Put standing rules in <code>AGENTS.md</code>, and add skills or plugins for work you repeat. See <a href="/guide/customizing">Customizing TeXRA</a>.</p>
  </details>
</section>

<style>
.VPHome section {
  max-width: 1080px;
  margin: 0 auto;
  padding: 3rem 1.5rem 0;
}
.VPHome section h2 {
  margin: 0 0 1.25rem;
  padding: 0;
  border: 0;
  font-size: 1.5rem;
  font-weight: 650;
  line-height: 1.3;
}
.VPHome section h3 {
  margin: 0 0 0.5rem;
  font-size: 1.05rem;
  line-height: 1.45;
  text-wrap: balance;
}
.VPHome section p {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}

.trust-row {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 2.5rem;
}
.VPHome .trust-row h2 {
  margin-bottom: 0.4rem;
  font-size: 1.05rem;
}

.cases-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 1rem;
}
.case-card {
  padding: 1.5rem;
  background: var(--vp-c-bg-soft);
  border-radius: 12px;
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

.VPHome .faq-section details {
  margin: 0;
  padding: 0;
  border-bottom: 1px solid var(--vp-c-divider);
}
.faq-section details:first-of-type {
  border-top: 1px solid var(--vp-c-divider);
}
.VPHome .faq-section summary {
  margin: 0;
  padding: 1rem 0;
  font-weight: 600;
  font-size: 0.95rem;
  cursor: pointer;
  list-style: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  color: var(--vp-c-text-1);
}
.faq-section summary::-webkit-details-marker {
  display: none;
}
.faq-section summary::after {
  content: '+';
  font-size: 1.25rem;
  font-weight: 300;
  color: var(--vp-c-text-3);
  transition: transform 0.2s;
}
.faq-section details[open] summary::after {
  content: '\2212';
}
.VPHome .faq-section details p {
  max-width: 44rem;
  margin: 0 0 1rem;
  font-size: 0.92rem;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.faq-section details p a {
  color: var(--vp-c-brand);
}

@media (max-width: 768px) {
  .trust-row,
  .cases-grid,
  .VPHome .work-list li {
    grid-template-columns: 1fr;
  }
  .trust-row {
    gap: 1.5rem;
  }
}
</style>
