<script setup>
import DesktopDownloadCard from '../.vitepress/components/DesktopDownloadCard.vue';
</script>

# Installation

Choose the desktop app, the VS Code extension or the terminal. You can install more than one: they share your API keys, settings and task history.

## Desktop app

For macOS, and for Linux on x86-64:

<DesktopDownloadCard />

See [Desktop app](./desktop.md).

## VS Code

You need VS Code 1.125 or newer. Search for **TeXRA** in the Extensions view and install the pre-release version, or run:

```bash
code --install-extension texra-ai.texra --pre-release
```

For editors that use [Open VSX](https://open-vsx.org/extension/texra-ai/texra), search for the same name there. See [VS Code](./vscode.md).

## Terminal

You need Node.js 22.22.2 or a later 22.x release, or 24.15 or newer:

```bash
npm install -g @texra-ai/cli@preview
```

See [Terminal](./texra-cli.md).

## Connect a model {#setting-up-api-keys}

You need an API key from a model provider or a supported subscription. TeXRA has no account of its own.

- **Desktop app and VS Code:** open **Settings → Models**. Sign in under **Subscriptions**, or add a key under **API keys**. Each provider's row links to the page where you get a key.
- **Terminal:** run `texra setup`. In a chat, type `/key` to add a key or `/login` to sign in to a subscription.

The three apps share the keys you save, which are stored in `~/.texra/secrets/`, readable only by your user account.

You can also set a key in the environment or in a `.env` file in the project folder, for example `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GOOGLE_API_KEY`. A saved key is used first, then the project's `.env`, then the environment. Do not commit the `.env` file.

[Models](./models.md) lists the providers and subscriptions.

## Add local tools

TeXRA uses the research software on your computer. Install what your work needs:

- **LaTeX**, to compile and compare documents: see [Set up LaTeX](./writing.md#set-up-latex).
- **Lean**: see [Lean](./lean.md).
- **Wolfram, Python and others**: see [Research tools](./research-tools.md).

## Check the installation

In the terminal, run:

```bash
texra doctor
```

It checks Node.js, the project folder, your models, the LaTeX tools and the project's settings file. If you do not compile LaTeX, ignore its LaTeX rows.

If something fails, see [Troubleshooting](./troubleshooting.md). Otherwise, start your first task with the [Quick start](./quick-start.md).
