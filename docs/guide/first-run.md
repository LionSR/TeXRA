# First run

This walkthrough runs your first task, a polish of a `.tex` file, and shows how to inspect what changed in VS Code or the terminal. It takes under five minutes.

If you have not installed TeXRA yet, see the [installation guide](./installation.md).

::: tip Guided setup on a fresh install
On a fresh install, the setup assistant can run this workflow interactively:
it checks your environment, asks about your project, runs the same polish
example, and displays the resulting diff. Start it at any time with
**TeXRA: Run Setup Assistant** from the Command Palette in VS Code or
`texra setup` in the terminal. This page documents the same steps manually.
:::

## Add a key or connect a subscription

Configure a model credential before running a task using either option below:

- **Use your own provider API key**: Anthropic, OpenAI, Google, and
  more. See
  [Quick start: add a key or connect a subscription](./quick-start.md#add-a-key-or-connect-a-subscription).
- **Use a ChatGPT subscription**: OpenAI models through your ChatGPT plan.
  In VS Code, open **Settings → Models → Subscriptions** and use the
  ChatGPT sign-in section; in the terminal, run `texra auth chatgpt login`.
  Grok subscriptions are connected from the same section; Kimi Code and the GLM
  Coding Plan use API keys configured under **Settings → Models → API keys**.

## Get a sample file

If you already have a working draft, skip this step.
Otherwise:

### In VS Code

Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`) and run
**`TeXRA: Create Sample Project`**. This creates a sample workspace containing
`texra-sample/draft.tex`.

### In the terminal

Any `.tex` file works. If you want a quick test file:

```sh
cat > draft.tex <<'EOF'
\documentclass{article}
\begin{document}
The proposed method achieves significant improvements over the baseline,
which is something that is very important for the field, and we will
demonstrate this in the following sections through various experiments.
\end{document}
EOF
```

## Run a polish

### In VS Code

1. Open the folder containing `draft.tex`.
2. Select the TeXRA icon in the Secondary Side Bar.
3. Pick
   **Sonnet 5.5** (`anthropic/claude-sonnet-5-5`) from the **Model** menu (or any available model).
4. Type an instruction that names the file:
   > Polish draft.tex: tighten the prose. Preserve all math and citations.
5. Select **Start task** (the arrow button).

The Tasks view opens and streams progress live. The assistant reads `draft.tex`,
edits it in place, and compiles it, prompting you to approve each edit with a
preview of the change. When it finishes, review the file in the editor or with
`git diff`.

### In the terminal

```bash
texra run chat \
  --instruction "Polish draft.tex: tighten the prose. Preserve all math and citations." \
  --print
git diff draft.tex
```

## How the task ran

The assistant read `draft.tex`, applied edits using its file tools, and compiled
the document. For tasks that require programmatic verification—such as adding
referee comments without altering the existing text—it runs a
[program](./programs.md):

```bash
texra run annotate --input draft.tex --instruction "Read as a first-time reader"
```

## Next steps

- [**Polish a draft**](./workflows/polish-a-draft.md): workflow guidance for polishing a draft
- [**The assistant and programs**](./programs.md): built-in programs and chat tasks
- [**Models**](./models.md): selecting a model for your task
- [**TeXRA CLI**](./texra-cli.md): sign-in, project defaults, headless output formats
- [**LaTeX Diff**](./latex-diff.md): marked-up PDFs showing document changes
