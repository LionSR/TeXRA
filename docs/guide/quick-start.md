# Quick start guide

On a fresh install, the **setup assistant** guides you through connecting a model, checking your environment, and running a first task. This page is the reference for the **New task** view in VS Code and its CLI equivalents.

<QuickStartHero />

<p class="hero-caption">The New task view: pick a model, write one sentence that names your file, and select Start task.</p>

## Overview

Editing a document typically takes five steps:

1. Pick a model
2. Write a short instruction that names your file
3. Select **Start task**
4. Approve the program run the assistant proposes
5. Review the diff

::: tip Get started walkthrough
Inside VS Code you can open the **Get started with TeXRA** walkthrough from the Get Started page
(or by running `TeXRA: Open Getting Started Walkthrough`). It covers the same setup sequence in four steps (connect a
model, open your paper, run the setup assistant, your first task) and links directly to the relevant commands.
:::

::: tip Using the terminal
This guide covers the VS Code extension. If you installed the
[CLI](./texra-cli.md), the same assistant runs from the command line: start an
interactive session with `texra chat`, or run a single program with
`texra run annotate --input draft.tex`.
:::

## Add a key or connect a subscription

On a fresh install, the TeXRA panel opens on a **Welcome to TeXRA** page. It lists the model providers that are already usable (for example an API key in your environment) and offers two quick ways to connect one (other subscriptions connect from Settings):

1. **Use your own API keys**: Open **Settings → Models → API keys** (gear icon at the top of the panel) and paste a provider key, or add keys to a project `.env` file.
2. **Use ChatGPT subscription**: Sign in under **Settings → Models → Subscriptions**.
3. **Other provider subscriptions**: Connect Grok (xAI), Kimi Code, or the GLM Coding Plan from the same **Models** page.

See [Models → Setting API keys](./models.md#setting-api-keys) for the full provider list. TeXRA does not require a TeXRA account; model requests use your configured provider credentials directly.

Once a model is ready, **Run Setup Assistant** on the same page starts the **setup assistant**, which checks your environment, runs a short test edit, and displays the resulting diff. [First run](./first-run.md) covers the same steps manually.

::: tip CLI credentials
The terminal supports the same authentication methods: provider environment variables for your own keys,
`texra auth chatgpt login` for a ChatGPT subscription, `texra auth grok login`
for a Grok (xAI) subscription, or `/login` in a chat to manage the ChatGPT and
Grok sign-ins. Running `texra` without any of these opens the chat with a
**Connect a model** panel instead of an error. `texra setup` is the terminal equivalent of the setup
assistant: it guides you through signing in to ChatGPT or entering an API key, checking your
environment, and running your first task. See the
[Authentication section](./texra-cli.md#authentication) of the CLI guide.
:::

## The New task view in detail

Open the TeXRA panel from the TeXRA icon in the Secondary Side Bar, or run **TeXRA: New Task**
(`Ctrl+Alt+M`, `Cmd+Option+M` on macOS).

### Choose a model and write the instruction

Use the menu at the bottom of the instruction box to select a model (for example,
**Sonnet 5.5**, ID `anthropic/claude-sonnet-5-5`). You do not select an agent:
a single assistant handles every task and delegates larger tasks to helper
agents and [programs](./programs.md) as needed.

Enter your instruction and target file in the text area:

```
Polish main.tex: improve the clarity and flow, and make the technical
explanations more accessible. Fix grammatical issues and awkward phrasing.
Keep the terminology consistent and do not change the equations.
```

::: tip Effective Instructions
Be specific about your objectives: state both what the assistant should improve and what constraints (notation, theorem numbering, environment structures) it must preserve.
:::

To include figures or other media, select **Attach** in the instruction box.

### Approve proposed actions

The assistant edits your files directly and requests approval before each change
according to your approval policy. For tasks handled by a
[program](./programs.md) (`annotate` for referee comments, `prove` for Lean
proofs), it proposes a program run; the proposal card displays the program name,
instruction, and target files. Approve the proposal, or select **Edit** to
change the file list first.

### Start and monitor the task

Select **Start task** (<wa-icon library="texra" name="arrow-up"></wa-icon>). The Tasks view opens in the TeXRA panel and streams progress live. See the [Tasks view guide](./progress-board.md) for details.

<GuideIntroHero />

<p class="hero-caption">The Tasks view streams progress live (helper agents and tool calls).</p>

### Review results

Changes are written directly to your project files. Open them in the editor or run
`git diff` to inspect what changed, or ask the assistant for a `latexdiff` PDF to
view marked-up changes in the compiled document.

## From the CLI

The same assistant and programs run from the terminal. After
`npm install -g @texra-ai/cli` (Node.js 22.22.2 or later in 22.x, or Node.js 24.15 or later) or
`brew install texra-ai/tap/texra`:

```bash
# Set ANTHROPIC_API_KEY / OPENAI_API_KEY in your shell, or connect a subscription:
texra auth chatgpt login

# Or run the guided setup for credentials, environment checks, and your first task:
texra setup

# One-shot run: the assistant edits draft.tex in place and prints its answer.
texra run chat \
  --instruction "Improve the clarity of draft.tex; preserve math and citations." --print

# Or open an interactive chat:
texra chat
```

::: tip Included API credits on paid plans
Claude Max/Team and ChatGPT Pro/Business subscriptions include monthly API credits usable with a standard provider API key; see [Getting API keys](./installation.md#setting-up-api-keys).
:::

Task history is shared across the CLI, VS Code extension, and desktop app, so a
task started in the CLI appears in the Tasks view (and vice versa). See the
[TeXRA CLI guide](./texra-cli.md) for sign-in, project defaults, and headless
output formats.

## Common quick tasks

Some common tasks to try with TeXRA. Ask the assistant in the New task view, or run the program from the terminal:

| Task                     | Ask the assistant                                                     | From the terminal                                                                               |
| :----------------------- | :-------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| Proofread a draft        | "Proofread draft.tex: fix typos, grammar and LaTeX formatting only."  | `texra run chat --instruction "Proofread draft.tex: typos, grammar and LaTeX formatting only."` |
| Polish writing style     | "Polish draft.tex for clarity and flow; keep the math and citations." | `texra run chat --instruction "Polish draft.tex for clarity and flow."`                         |
| Review as a first reader | "Annotate draft.tex as a first-time reader would."                    | `texra run annotate --input draft.tex --instruction "Read as a first-time reader"`              |
| Build slides             | "Turn paper.tex into a Beamer slide deck, slides.tex."                | `texra run chat --instruction "Turn paper.tex into a Beamer slide deck, slides.tex."`           |

## Understanding the output

Tasks modify your project files directly, so changes appear in your editor and
`git diff`. Each task also creates a run folder under `executions/<run-id>/` in
the project's storage directory under `~/.texra` (shared by the CLI, VS Code,
and the desktop app) that stores its conversation history and logs. See
[First run](./first-run.md) for the terminal walkthrough.

## Next steps

After your first task with TeXRA, you can:

- Explore the [programs](./programs.md) for specialized tasks
- Learn about [LaTeX diff](./latex-diff.md) for comparing document versions
- Customize your workflow with [configuration](./configuration.md)

For issues or questions, see the [troubleshooting guide](/guide/troubleshooting) or open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues).
