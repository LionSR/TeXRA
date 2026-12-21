# Quick start

Run a first task on a LaTeX file. It takes about five minutes. If TeXRA is not
installed yet, start with [Installation](./installation.md).

::: tip Prefer to be guided?
Run **TeXRA: Run Setup Assistant** in VS Code, choose **Set up with Bot** in the
desktop app, or run `texra setup` in a terminal. It connects a model, checks your
tools and helps you with a first task.
:::

## Add a key or connect a subscription

Use whichever model access you already have:

- **API key**: paste it under **Settings → Models → API keys**, or set it in a
  project `.env` file or your shell.
- **ChatGPT or Grok**: sign in under **Settings → Models → Subscriptions**, or run
  `texra auth chatgpt login` or `texra auth grok login`.
- **Kimi Code or GLM Coding Plan**: enter the plan's key in the **Coding plans**
  section of the same page.

You can add more later and choose a model for each task. See [Models](./models.md).

## Get a file

Use a draft of your own, or create a small one:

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

## Start the task

In the desktop app or VS Code, open the folder, start a **New task**, pick a model
and write:

```
Polish draft.tex: tighten the prose. Preserve all math and citations.
```

<QuickStartHero />

<p class="hero-caption">New task in VS Code: one instruction, one model, Start task.</p>

In a terminal, run `texra chat` for a conversation, or a single task:

```bash
texra run --instruction "Polish draft.tex: tighten the prose. Preserve all math and citations." --print
```

There is no agent to choose. One assistant does the work and hands large parts to
helper agents.

## Review the result

The assistant edits `draft.tex` in place. By default it does not stop to ask; set
**Settings → General → Approval** to **Ask** to review each edit and command
first. Either way, the conversation shows every edit as a diff, and `git diff`
shows the total. Ask for a `latexdiff` PDF to see the changes in the typeset
document.

The task stays in your history. You can continue it from the desktop app, VS Code
or a terminal.

## Next steps

- [Research tools](./research-tools.md): literature, Wolfram and Zotero
- [Lean 4 proofs](./lean.md)
- [Polish a draft](./workflows/polish-a-draft.md): getting a careful edit
- [Customizing TeXRA](./customizing.md): rules for your project
