<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/public/logo-mark-reversed.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/public/logo-mark.svg" />
  <img src="docs/public/logo-mark.svg" alt="TeXRA" width="96" />
</picture>

# TeXRA

**Open a new research direction.**<br />
An open-source workspace for theory: derive, compute and prove in Lean, on the desktop, in VS Code and in the terminal.

[![GitHub Stars](https://img.shields.io/github/stars/LionSR/TeXRA?style=flat&color=6F387A&logo=github)](https://github.com/LionSR/TeXRA)
[![VS Code installs](https://vsmarketplacebadges.dev/installs-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![CLI downloads](https://img.shields.io/npm/dm/@texra-ai/cli?label=CLI%20downloads&color=6F387A)](https://www.npmjs.com/package/@texra-ai/cli)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A?style=flat)](LICENSE)

[Website](https://texra.ai) · [Docs](https://texra.ai/guide/) · [Install](#install) · [Made with TeXRA](#made-with-texra) · [Worldline SDK](https://texra.ai/worldline)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/public/app/society-5-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="docs/public/app/society-5-light.webp" />
  <img src="docs/public/app/society-5-light.webp" alt="The TeXRA desktop app on one task: groups of agents that started agents of their own. One group proved the easy case, one found the main argument wrong, and a new group starts on a new idea." width="860" />
</picture>

<sub>The desktop app on a made-up example task. Each group started agents of its own.</sub>

</div>

Any chatbot will give you a proof. The hard part is knowing whether it is right.
TeXRA works on your problem in your own files, and leaves you something you can
check: a proof Lean accepts, a script you can run again, a derivation redone by
an agent that never saw the first one.

It has already been used for a
[227,000-line Lean library](https://arxiv.org/abs/2607.07857) of tensor-network
theory and for [14,116 quantum codes](https://arxiv.org/abs/2510.20728)
certified in Lean.

- **It tries to prove itself wrong.** Prove, refute and compute at the same
  time, then have a different model look for the gap.
- **It works with the tools of the field.** A live Lean 4 server, Python,
  Wolfram, Zotero and LaTeX, on files you keep.
- **It stays on a problem.** Every task is saved. Leave it running, come back
  after a crash, or fork it to try another route.
- **It learns your project.** Notation, conventions and what is already settled
  stay in notes and programs that later tasks use.
- **It has no lock-in.** There is no TeXRA account. Use API keys, a subscription
  you already pay for, or your own Codex, Claude Code or Antigravity. Requests
  go straight from your machine to the provider.

## Install

| App                  | How                                                                                                                                           |
| :------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| **Desktop**          | [Download for macOS or Linux](https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true)                                             |
| **VS Code** (1.125+) | `code --install-extension texra-ai.texra --pre-release`, or [Open VSX](https://open-vsx.org/extension/texra-ai/texra) for Cursor and Windsurf |
| **Terminal**         | `npm install -g @texra-ai/cli@preview` (Node.js 22.22.2+ or 24.15+)                                                                           |

Add a key in **Settings → Models**, or let the terminal guide you:

```sh
texra setup    # connect a model and run a first task
texra chat     # then just talk to it
```

The three apps share credentials, settings and task history.
[Installation](https://texra.ai/guide/installation) and
[Quick Start](https://texra.ai/guide/quick-start) have the details.

## What to ask for

> Work toward a proof of the conjecture in `notes.tex`. Try three independent
> routes, and have a different model look for gaps in each.

> Rederive every numbered equation in the appendices, one helper per appendix.

> Formalize Section 2 in Lean 4, and list what is still unproved.

Some jobs come as ready-made programs, which you can also start from the
terminal. They edit your files in place, so commit first:

```sh
texra run annotate --input paper.tex        # mark what a referee would question
texra run prove --input Proofs/Basic.lean   # complete proofs with Lean diagnostics
```

Guides: [Agents and scripts](https://texra.ai/guide/agents) ·
[Research tools](https://texra.ai/guide/research-tools) ·
[Lean 4](https://texra.ai/guide/lean) ·
[Writing](https://texra.ai/guide/writing) ·
[Models](https://texra.ai/guide/models)

## Made with TeXRA

- **[TNLean](https://github.com/LionSR/TNLean):** tensor-network theory in
  Lean 4, with a [paper](https://arxiv.org/abs/2607.07857).
- **[QICLean](https://github.com/LionSR/QICLean)** and
  **[MIPStarRE](https://github.com/LionSR/MIPStarRE):** quantum information, and
  mathematics around MIP\* = RE, in Lean.
- **[gaussianx](https://github.com/LionSR/gaussianx):** quantum many-body physics
  with Gaussian and non-Gaussian states, in JAX.
- **[Co-Designing Quantum Codes with Transversal Diagonal Gates](https://arxiv.org/abs/2510.20728):**
  codes found with multi-agent systems.
- **[Can Theoretical Physics Research Benefit from Language Agents?](https://arxiv.org/abs/2506.06214):**
  the position paper behind TeXRA, published at
  [ICML 2026](https://proceedings.mlr.press/v306/lu26av.html).

[All papers and projects](https://texra.ai/work-using-texra). To add yours, open
an issue or a pull request.

## Build on it

TeXRA runs on two TypeScript libraries, written in Effect 4, that you can use in
your own app:

- **[Worldline](packages/harness/README.md)** (`@texra-ai/worldline`): write long
  agent work as a program that is recorded, resumed and forked. It has 13
  runnable [examples](packages/harness/example/README.md).
- **[`@texra-ai/llm`](packages/llm/README.md):** one typed model interface over
  ten providers.

Also open source: [llm-zoo](https://github.com/texra-ai/llm-zoo) ·
[scientific skills](https://github.com/texra-ai/texra-scientific-skills) ·
[Lean skills](https://github.com/texra-ai/texra-lean-skills) ·
[Zotero cleanup skills](https://github.com/texra-ai/zotero-cleanup-skills)

## Contributing

```sh
corepack pnpm install
npm run compile:fast
npm run gate && npm test    # before opening a pull request
```

[AGENTS.md](AGENTS.md) has the rules for people and agents, and
[src/README.md](src/README.md) the source map. Coming from 0.40? 1.0 starts with
a fresh task history and leaves your old state and research files untouched; the
[changelog](CHANGELOG.md) lists what changed.

## Support

[Issues](https://github.com/LionSR/TeXRA/issues) ·
[Security](SECURITY.md) ·
[contact@texra.ai](mailto:contact@texra.ai) ·
[Sponsor on GitHub](https://github.com/sponsors/texra-ai) ·
[Buy Me a Coffee](https://buymeacoffee.com/texra.ai)

[Apache-2.0](LICENSE) © TeXRA Team 2024–2026 ·
[Terms](https://texra.ai/terms) · [Providers](https://texra.ai/providers)
