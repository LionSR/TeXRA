<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/public/logo-mark-reversed.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/public/logo-mark.svg" />
  <img src="docs/public/logo-mark.svg" alt="TeXRA" width="120" />
</picture>

# TeXRA

**Open a new research direction with many models.**<br />
An open-source workspace for theory, on the desktop, in VS Code, and in the terminal.

[![Desktop](https://img.shields.io/badge/Desktop-latest-6F387A)](https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true)
[![npm version](https://img.shields.io/badge/CLI-latest-6F387A)](https://github.com/LionSR/TeXRA/releases?q=cli-v&expanded=true)
[![VS Code Marketplace](https://img.shields.io/badge/VS%20Code-latest-6F387A)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![Open VSX Version](https://img.shields.io/badge/Open%20VSX-latest-6F387A)](https://open-vsx.org/extension/texra-ai/texra/versions)

[![GitHub Stars](https://img.shields.io/github/stars/LionSR/TeXRA?style=flat&color=6F387A&logo=github)](https://github.com/LionSR/TeXRA/stargazers)
[![Installs](https://vsmarketplacebadges.dev/installs-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![Rating](https://vsmarketplacebadges.dev/rating-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![CLI downloads](https://img.shields.io/npm/dm/@texra-ai/cli?label=CLI%20downloads)](https://www.npmjs.com/package/@texra-ai/cli)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A?style=flat)](LICENSE)

[Desktop App](https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true) · [Docs](https://texra.ai/guide/) · [Install](#install) · [Programs](#programs) · [Models](#models) · [Work with TeXRA](#work-produced-with-texra) · [Worldline SDK](#build-on-texras-runtime) · [Sponsor](https://github.com/sponsors/texra-ai)

</div>

---

One model can now solve a problem in two hours. TeXRA is recursive collective intelligence: many models work together, check each other, and build on what the others found.

- **Many models.** Claude, GPT, Gemini, Grok, DeepSeek and others can work on one problem. Each agent can run on a different model, with an API key or a subscription you already have.
- **Agents start agents.** An agent splits its work among others, and they can split it again. Scripts run them in parallel over problems, files or parameters.
- **They check each other.** A goal is worked on in rounds. When it is claimed to be met, an agent that did not do the work checks every requirement, and what fails goes back.
- **Each task builds on the last.** Agents keep notes and write their own programs. Later tasks in the project can read and run them.
- **You keep the record.** Every task is saved. Resume it after a crash, or fork it to try another route.

It works in your own files, with Wolfram, Python, a live Lean 4 server, Zotero and
LaTeX. There is no TeXRA account, and model requests go straight from your machine
to the provider.

## Install

- **Desktop App** (macOS and Linux): download from
  [TeXRA Desktop releases](https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true).
- **VS Code extension & Terminal CLI:**

```sh
# VS Code 1.125+ (also Cursor, Windsurf, Antigravity)
code --install-extension texra-ai.texra --pre-release

# Terminal CLI (Node.js 22.22.2+ or 24.15+)
npm install -g @texra-ai/cli@preview
```

Add an API key in **Settings → Models** (or `texra auth chatgpt login` /
`texra auth grok login`), then open a project folder or start from the terminal:

```sh
texra setup                                 # guided setup and first task
texra chat                                  # interactive chat
texra run annotate --input paper.tex        # mark what a referee would question
texra run prove --input Proofs/Basic.lean   # complete proofs with Lean diagnostics
```

All three apps share credentials, settings, and task history. See the
[Installation](https://texra.ai/guide/installation) and
[Quick Start](https://texra.ai/guide/quick-start) guides.

## Programs

Ask the assistant in plain words or run `texra run <program> --input <file>`
([full catalog](https://texra.ai/guide/programs)):

| Family     | Programs                                             | What it returns                                               |
| :--------- | :--------------------------------------------------- | :------------------------------------------------------------ |
| **LaTeX**  | `annotate`, `transcribe`                             | Referee comments checked to change nothing else; a transcript |
| **Lean 4** | `prove`, `lean-simplify`, `blueprint`, `lean-search` | Proofs verified with zero errors, zero `sorry`, no new axioms |

## Models

Direct routes to Anthropic, OpenAI, Google Gemini, DeepSeek, xAI Grok, Moonshot
Kimi, Alibaba Qwen, Zhipu GLM, MiniMax, and Meta Muse, plus ChatGPT, Grok, Kimi
Code, and GLM subscriptions and custom OpenAI Responses, Anthropic Messages, or
Gemini Interactions endpoints. Mix models freely across helper agents and
programs ([Models guide](https://texra.ai/guide/models)).

## Work produced with TeXRA

- **Lean 4 formalizations:** [TNLean](https://github.com/LionSR/TNLean)
  (tensor-network theory and MPS), [QICLean](https://github.com/LionSR/QICLean)
  (quantum information and channels),
  [MIPStarRE](https://github.com/LionSR/MIPStarRE) (MIP\* = RE).
- **Papers:**
  [Can Theoretical Physics Research Benefit from Language Agents?](https://arxiv.org/abs/2506.06214)
  (ICML 2026) ·
  [Multi-agent Autoformalization of Tensor Network Theory](https://arxiv.org/abs/2607.07857)
  (2026) ·
  [Co-Designing Quantum Codes with Transversal Diagonal Gates via Multi-Agent Systems](https://arxiv.org/abs/2510.20728)
  (2025) ·
  [Agentic Publication Protocol](https://arxiv.org/abs/2606.27386) (2026).

More at [texra.ai/work-using-texra](https://texra.ai/work-using-texra).

## Build on TeXRA's runtime

TeXRA's core ships as two TypeScript libraries, written in Effect 4, that you can
use in your own app. Start at [texra.ai/worldline](https://texra.ai/worldline).

- **[Worldline (`@texra-ai/worldline`)](packages/harness/README.md):** Durable,
  forkable agent runtime in Effect backed by SQLite, with crash-tested recovery,
  plain-JS multi-agent scripts in QuickJS, approvals, plugins, browser-safe UI
  views, and 14 runnable examples.
- **[`@texra-ai/llm`](packages/llm/README.md):** Pure Effect `Model` over OpenAI
  Responses, Anthropic Messages, and Google Interactions (10 providers, 140+
  `llm-zoo` models, typed `ModelError`, lazy SDK loading, and wire cassettes).

Companion MIT-licensed repositories under [texra-ai](https://github.com/texra-ai):

[![llm-zoo](https://img.shields.io/github/stars/texra-ai/llm-zoo?style=flat&label=llm-zoo&color=6F387A)](https://github.com/texra-ai/llm-zoo)
[![texra-scientific-skills](https://img.shields.io/github/stars/texra-ai/texra-scientific-skills?style=flat&label=texra-scientific-skills&color=6F387A)](https://github.com/texra-ai/texra-scientific-skills)
[![texra-lean-skills](https://img.shields.io/github/stars/texra-ai/texra-lean-skills?style=flat&label=texra-lean-skills&color=6F387A)](https://github.com/texra-ai/texra-lean-skills)
[![zotero-cleanup-skills](https://img.shields.io/github/stars/texra-ai/zotero-cleanup-skills?style=flat&label=zotero-cleanup-skills&color=6F387A)](https://github.com/texra-ai/zotero-cleanup-skills)

<details>
<summary>Workspace packages, upgrading from 0.40, and development</summary>

- **Packages:** [`@texra-ai/worldline`](packages/harness/README.md) ·
  [`@texra-ai/llm`](packages/llm/README.md) ·
  [`@texra-ai/texra`](packages/texra/AGENTS.md) ·
  [`packages/extension`](packages/extension/README.md) · `packages/desktop` ·
  [`@texra-ai/cli`](packages/cli/README.npm.md) · `packages/trace-viewer`
- **Upgrading from 0.40:** 1.0 starts with fresh SQLite history (0.40 JSON
  state and your research files are untouched), shares keys in
  `~/.texra/secrets/`, retires TeXRA accounts / OpenRouter / Copilot / custom
  agent YAML files, and uses `provider/id[@effort]` model names. See
  [CHANGELOG.md](CHANGELOG.md).
- **Development:** `corepack pnpm install`, `npm run typecheck`, `npm run gate`,
  `npm run test:pure`. Architecture guide: [AGENTS.md](AGENTS.md).

</details>

## Support & License

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub_Sponsors-EA4AAA?style=flat&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/texra-ai)
[![Buy Me a Coffee](https://img.shields.io/badge/Support-Buy_Me_a_Coffee-FFDD00?style=flat&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/texra.ai)

[Full Docs](https://texra.ai/guide/) · [GitHub Issues](https://github.com/LionSR/TeXRA/issues) · [SECURITY.md](SECURITY.md) · [contact@texra.ai](mailto:contact@texra.ai)

Licensed under [Apache-2.0](LICENSE). © TeXRA Team 2024–2026. [Terms](https://texra.ai/terms) · [Providers](https://texra.ai/providers)
