<div align="center">

<img src="https://raw.githubusercontent.com/LionSR/TeXRA/main/packages/extension/resources/logo-512x512.png" alt="TeXRA" width="84" />

# TeXRA

**Open a new research direction.**<br />
Put the AI subscriptions you already have on one hard problem. In VS Code, Cursor, Windsurf and Antigravity.

[![Installs](https://vsmarketplacebadges.dev/installs-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![Rating](https://vsmarketplacebadges.dev/rating-short/texra-ai.texra.svg)](https://marketplace.visualstudio.com/items?itemName=texra-ai.texra)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A)](https://github.com/LionSR/TeXRA/blob/main/LICENSE)

[Website](https://texra.ai) · [Quick start](https://texra.ai/guide/quick-start) · [VS Code guide](https://texra.ai/guide/vscode) · [GitHub](https://github.com/LionSR/TeXRA)

<img src="https://raw.githubusercontent.com/LionSR/TeXRA/main/docs/public/app/first-4-light.webp" alt="A task in TeXRA: one agent tries to prove a claim, one tries to refute it, one computes, and the answer is that it fails at n = 40." width="820" />

</div>

## Start

1. Open your project folder and select the **TeXRA** icon in the Secondary Side Bar.
2. Connect what you have: a ChatGPT, Grok, Kimi Code or GLM subscription, or an API key. Add several to use them together.
3. Choose **New task** and paste this:

```text
Is n² + n + 41 prime for every whole number n? Use three agents that do not see each other's work: one tries to prove it, one tries to refute it, and one computes. Then compare what they found.
```

By default TeXRA edits files and runs commands without asking. To approve each one, set **Settings → General → Approval** to **Ask**.

## What it does

- **Your subscriptions work together.** One task can use your ChatGPT plan, your Grok plan and your API keys, with a different one for each agent. [Models](https://texra.ai/guide/models)
- **Codex, Claude Code and Antigravity join in**, with their own sign-in. [Coding agents](https://texra.ai/guide/agents#coding-agents)
- **They check each other.** Ask for separate attempts, then have one look for the gap in another's. [Agents](https://texra.ai/guide/agents)
- **It uses the tools you use.** [Lean 4](https://texra.ai/guide/lean), Python, Wolfram, Zotero and LaTeX. [Research](https://texra.ai/guide/research-tools)
- **You see each edit.** Open any change as a VS Code diff, or as a PDF with the changes marked. [Review changes](https://texra.ai/guide/vscode#review-changes)
- **Long work keeps going.** On macOS and Linux it continues after you close the window. Resume a task, or fork it to try another route.

There is no TeXRA account. Requests go straight from your computer to the model provider.

## Good to know

- It needs VS Code 1.125 or later. To compile LaTeX, install a TeX distribution and Perl. **TeXRA: Run Setup Assistant** checks what is missing.
- There is also a [desktop app](https://texra.ai/guide/desktop) and a [terminal app](https://texra.ai/guide/texra-cli). All three share your tasks, keys and settings.
- Version 1.0 starts with an empty task list. Your files are not changed. See the [changelog](https://texra.ai/changelog).

## Help

Read [Troubleshooting](https://texra.ai/guide/troubleshooting), open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues), or write to [contact@texra.ai](mailto:contact@texra.ai).

[Apache-2.0](https://github.com/LionSR/TeXRA/blob/main/LICENSE) · [Terms](https://texra.ai/terms) · [Providers](https://texra.ai/providers) · [Sponsor](https://github.com/sponsors/texra-ai)
