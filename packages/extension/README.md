<div align="center">

<img src="https://raw.githubusercontent.com/LionSR/TeXRA/main/packages/extension/resources/logo-512x512.png" alt="TeXRA" width="84" />

# TeXRA

**Open a new research direction with many models.**<br />
An open-source workspace for theory, in VS Code, Cursor, Windsurf, and Antigravity.

[![VS Code Marketplace](https://img.shields.io/badge/VS%20Code-latest-6F387A)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![Installs](https://vsmarketplacebadges.dev/installs-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![Rating](https://vsmarketplacebadges.dev/rating-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![Open VSX Version](https://img.shields.io/badge/Open%20VSX-latest-6F387A)](https://open-vsx.org/extension/texra-ai/texra/versions)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A)](https://github.com/LionSR/TeXRA/blob/main/LICENSE)

[Quick Start](https://texra.ai/guide/quick-start) · [Programs](https://texra.ai/guide/programs) · [Lean 4](https://texra.ai/guide/lean) · [Models](https://texra.ai/guide/models) · [Desktop App](https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true) · [GitHub](https://github.com/LionSR/TeXRA)

</div>

---

One model can now solve a problem in two hours. TeXRA is recursive collective intelligence: many models work together, check each other, and build on what the others found.

TeXRA gives the model you choose your files, Wolfram and
Python, a live Lean 4 server, Zotero and LaTeX, and shows each edit as a diff.

Use an API key or a subscription you already have, and choose a model
for each task. Model calls go straight from your machine to the provider. There is no
TeXRA account.

## Quick start

1. Open a project folder in VS Code (1.125+) and click the **TeXRA** icon in the
   Secondary Side Bar.
2. Connect a model in **Settings → Models** (API keys, project `.env`, or
   ChatGPT / Grok / Kimi Code / GLM subscriptions).
3. Run **`TeXRA: Run Setup Assistant`** to check your LaTeX tools, then describe
   your task in **New task** and review results in **Tasks**, VS Code's diff
   editor, or compiled `latexdiff` PDFs.

Also available as a standalone
[Desktop App](https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true) and
[terminal CLI](https://github.com/LionSR/TeXRA/releases?q=cli-v&expanded=true); all three share
credentials, settings, SQLite task history, and a background service on macOS
and Linux.

## What it does

There is one assistant and no agent menu. Tell it what you need and which files
to work on; it runs shell commands, searches the web and Zotero, drives Lean 4,
hands coding to Codex, Claude Code, or Antigravity, fans large jobs out across
parallel helper agents, and runs autonomous multi-round goals verified by an
independent judge. Interrupted tasks resume from SQLite without repeating
finished work, and any task or message can be forked.

| Family     | Programs                                             | What it returns                                               |
| :--------- | :--------------------------------------------------- | :------------------------------------------------------------ |
| **LaTeX**  | `annotate`, `transcribe`                             | Referee comments checked to change nothing else; a transcript |
| **Lean 4** | `prove`, `lean-simplify`, `blueprint`, `lean-search` | Proofs verified with zero errors, zero `sorry`, no new axioms |

Tailor TeXRA with `AGENTS.md`, Markdown memory, `SKILL.md` skills, Claude Code,
Codex, or Antigravity plugins, MCP servers, and per-project approval controls
([Tailoring guide](https://texra.ai/guide/customizing)).

## Models

Direct routes to Anthropic, OpenAI, Google Gemini, DeepSeek, xAI Grok, Moonshot
Kimi, Alibaba Qwen, Zhipu GLM, MiniMax, and Meta Muse, plus ChatGPT, Grok, Kimi
Code, and GLM subscriptions and custom OpenAI Responses, Anthropic Messages, or
Gemini Interactions endpoints. Mix models freely across helper agents and
programs ([Models guide](https://texra.ai/guide/models)).

## Requirements & Docs

- **VS Code 1.125+** (or Cursor, Windsurf, Antigravity); **LaTeX + Perl** for
  compiling and diffing `.tex` files; optional Lean 4 (`lake`), WolframScript,
  ImageMagick/GraphicsMagick + Ghostscript, Codex CLI, Claude Code CLI,
  Antigravity CLI.
- **Upgrading from 0.40?** 1.0 starts with fresh SQLite state and shared
  credentials (your research files are untouched); see the
  [Changelog](https://github.com/LionSR/TeXRA/blob/main/CHANGELOG.md).
- **Documentation:** [texra.ai/guide](https://texra.ai/guide/) ·
  [Work produced with TeXRA](https://texra.ai/work-using-texra)

## Support & License

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub_Sponsors-EA4AAA?style=flat&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/texra-ai)
[![Buy Me a Coffee](https://img.shields.io/badge/Support-Buy_Me_a_Coffee-FFDD00?style=flat&logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/texra.ai)

[GitHub Issues](https://github.com/LionSR/TeXRA/issues) · [contact@texra.ai](mailto:contact@texra.ai) · [Apache-2.0](https://github.com/LionSR/TeXRA/blob/main/LICENSE) · [Terms](https://texra.ai/terms) · [Providers](https://texra.ai/providers)
