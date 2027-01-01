<script setup>
import DesktopDownloadCard from '../.vitepress/components/DesktopDownloadCard.vue';
</script>

# Installation

Pick one app to start. You can add the others later: they share your keys, settings and history.

## Desktop app

For macOS, and for Linux on x86-64. [More about the desktop app](./desktop.md)

<DesktopDownloadCard />

## VS Code

```bash
code --install-extension texra-ai.texra --pre-release
```

Or search for **TeXRA** in the Extensions view and choose the pre-release version. You need VS Code 1.125 or newer. Editors that use [Open VSX](https://open-vsx.org/extension/texra-ai/texra) have it too. [More about VS Code](./vscode.md)

## Terminal

```bash
npm install -g @texra-ai/cli@preview
```

You need Node.js 22.22.2 or later in 22.x, or 24.15 or later. With Homebrew, run `brew install texra-ai/tap/texra` instead. [More about the terminal](./texra-cli.md)

## Connect a model {#setting-up-api-keys}

TeXRA is free and has no account of its own. You pay your model provider, through a subscription or an API key.

<AppShot name="agents" :beats="4" :height="600" alt="The welcome page: ChatGPT, Grok, Kimi Code and GLM subscriptions connected, and Codex, Claude Code and Antigravity turned on." />

- **Desktop and VS Code:** use the welcome page, or **Settings → Models**.
- **Terminal:** run `texra setup`. In a chat, `/login` signs in to a subscription and `/key` adds a key.

You can also set a key in the environment or in a `.env` file in the project folder:

```bash
ANTHROPIC_API_KEY=...
OPENAI_API_KEY=...
```

A saved key is used first, then the project's `.env`, then the environment. Do not commit the `.env` file. [Models](./models.md) lists every provider and subscription.

## Add research software

TeXRA uses what is on your computer. Install only what your work needs:

- **LaTeX**, to compile papers: [Set up LaTeX](./writing.md#set-up-latex)
- **Lean**, for formal proofs: [Lean 4](./lean.md)
- **Python or Wolfram**, to compute: [Research](./research-tools.md#compute)

## Check that it works

```bash
texra doctor
```

It names what is missing and how to fix it. Skip its LaTeX rows if you do not use LaTeX.

**Next:** [ask your first question](./index.md#quick-start). Stuck? See [Troubleshooting](./troubleshooting.md).
