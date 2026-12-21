<script setup>
import RunParityHero from '../.vitepress/components/RunParityHero.vue';
</script>

# TeXRA

TeXRA is an open-source AI theorist for VS Code, desktop, and the terminal. It
assists with theoretical research—deriving results, checking calculations in
Wolfram, formalizing proofs in Lean 4, and delegating large tasks to helper
agents and programs—alongside manuscript preparation, LaTeX tooling, and figure
generation.

<GuideIntroHero />

<p class="hero-caption">A single task split across three programs in the TeXRA view. Select a delegation to inspect its output.</p>

## Get started

- [**Installation**](./installation.md): VS Code extension, desktop app, or the `texra` CLI
- [**First run**](./first-run.md): open a `.tex` file and run your first task
- [**Quick start**](./quick-start.md): step-by-step walkthrough in VS Code
- [**Desktop app**](./desktop.md): standalone macOS (`.dmg`) and Linux installers

## Use it

| Task                                    | Workflow                                                     |
| --------------------------------------- | ------------------------------------------------------------ |
| Verify proofs and derivations           | ask the assistant, see [Programs](./programs.md#other-tasks) |
| Formalize in Lean 4                     | [Lean 4 proofs](./lean.md)                                   |
| Search literature with verified sources | ask the assistant, see [Research tools](./research-tools.md) |
| Tighten prose in a draft                | [Polish a draft](./workflows/polish-a-draft.md)              |
| Fix typos, grammar, and notation        | ask the assistant, see [Programs](./programs.md#other-tasks) |
| Build slides from a paper               | ask the assistant, see [Programs](./programs.md#other-tasks) |
| Generate TikZ figures                   | [TikZ figures](./tikz-figures.md)                            |

## Understand the system

- [**The assistant and programs**](./programs.md): built-in programs and chat tasks
- [**Programs: how they work**](./agent-architecture.md): programmatic verification in built-in programs
- [**Multi-agent workflows**](./multi-agent-workflows.md): running helper agents and programs in parallel
- [**Models**](./models.md): choosing a model for a task
- [**Customizing TeXRA**](./customizing.md): project instructions, skills, plugins, and custom programs

## Why multi-agent

Theoretical work depends on long chains of steps: a sign error in Section 3
breaks Appendix C, a Lean proof needs the right lemma to close a goal, and a
numerical script has to match an analytical formula. The manuscript has its own
constraints: uniform notation across sections, verified citations in BibTeX, and
figures that compile cleanly.

General-purpose chatbots struggle with this:

- **Hallucinated citations**: without external search tools, models invent references.
- **Lost structure**: a single prompt rarely maintains theorem environments, `\label`/`\ref` links, BibTeX entries, and multi-file projects consistently.
- **No verification**: raw text output provides no way to check an algebra step, type-check a proof, or inspect changes as a diff.
- **No tools**: no WolframScript, no Mathlib search by type signature, and no compiler in the loop.

TeXRA's assistant and programs invoke external tools directly and return verifiable output.

## Shared workspace across VS Code, desktop, and CLI

The VS Code extension, the desktop app, and the `texra` CLI share the same
assistant, programs, credentials, and task history. A task started in the CLI appears live in
the extension and desktop **Tasks** list, and vice versa.

<RunParityHero />

<p class="hero-caption">The same task appears live across the terminal and the extension's Tasks list.</p>

```mermaid
graph TB
    User[User] --> |asks| Assistant[Assistant]
    Assistant --> WA[Programs]
    Assistant --> IA[Helper agents]
    Assistant --> Tools

    WA --> |edit, annotate, apply| Output[Versioned Output Files]
    Output --> Diff[Color-Coded Diff]

    IA --> Tools[Tool Access]
    Tools --> Search[Web / Zotero]
    Tools --> Lean[Lean 4 / Loogle / Mathlib]
    Tools --> Compile[LaTeX Compilation]
    Tools --> FileOps[File Operations]
    Tools --> Shell[Shell Commands]
    Shell --> Wolfram[WolframScript]
```

TeXRA works in two ways:

<AgentClasses />

<p class="hero-caption">A program runs a helper agent and verifies its output programmatically; the assistant works interactively using external tools.</p>

TeXRA combines three mechanisms: **reflection** (critiquing and revising output),
**tool use** (checking work against compilers, language servers,
and search APIs), and **planning** (breaking a problem into steps and adapting
as results come back).

## Who uses TeXRA

<FeatureCards
  min="220px"
  :cards="[
    {
      icon: 'book',
      title: 'Mathematicians',
      desc: 'Complex theorem environments, notation consistency across long proofs, Lean 4 formalization.',
    },
    {
      icon: 'bolt',
      title: 'Theoretical physicists',
      desc: 'Multi-file manuscripts with heavy equation environments, Feynman diagrams, large bibliographies.',
    },
    {
      icon: 'chart-line',
      title: 'Computational scientists',
      desc: 'Numerical methods, algorithm descriptions, convergence plots, reproducible workflows.',
    },
    {
      icon: 'graduation-cap',
      title: 'PhD students',
      desc: 'Thesis chapters with consistent notation, literature surveys in new subfields, talks from written work.',
    },
    {
      icon: 'users',
      title: 'Research groups',
      desc: 'Collaborations where every change is traceable and auditable by co-authors and referees.',
    },
  ]"
/>

## Privacy and data handling

**Personal API keys.** API calls go directly from your machine to the selected
model provider without passing through TeXRA servers. Your API keys go only
to the provider endpoint.

**[Slack in TeXRA Desktop](./desktop.md#slack).** When you connect Slack,
Slack sends channel events to TeXRA Cloud for channels the bot joins.
TeXRA Cloud relays your requests, replies, searches and shared files.
Your computer runs the task and sends relevant Slack context, including
nearby channel messages, to your chosen model provider.

**Provider subscriptions** (ChatGPT, Grok, Kimi Code, and the GLM Coding Plan).
Requests go directly from your machine to the provider. Connect ChatGPT
or Grok under **Settings → Models → Subscriptions** or use `/login` in the
CLI. In the **Coding plans** section, enter a Kimi Code or GLM key. For
GLM, enable plan tracking only when your key is covered by the plan.

In all modes, API keys are stored locally in `~/.texra/secrets/` (shared across
the extension, desktop app, and CLI, with owner-only file permissions; not
keychain-encrypted). You can also supply them via environment variables or a
`.env` file in your project.

## Support

Issues and feature requests: [GitHub](https://github.com/LionSR/TeXRA).
Contact: [contact@texra.ai](mailto:contact@texra.ai).
