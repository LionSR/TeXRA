# TeXRA in the terminal

**Open a new research direction.** TeXRA puts the AI subscriptions you already have on one hard problem, in your own files.

```sh
npm install -g @texra-ai/cli@preview
cd your-project
texra
```

Then paste this:

```text
Is n² + n + 41 prime for every whole number n? Use three agents that do not see each other's work: one tries to prove it, one tries to refute it, and one computes. Then compare what they found.
```

It needs Node.js 22.22.2 or later in 22.x, or 24.15 or later.

> **It acts without asking.** By default TeXRA edits files and runs commands on its own. To approve each one, start it with `texra chat --approval-policy ask`.

## Connect a model

Sign in to each subscription you have. One task can use all of them:

```sh
texra auth chatgpt login
texra auth grok login
```

Codex, Claude Code and Antigravity can [join with their own sign-in](https://texra.ai/guide/agents#coding-agents).

For an API key, enter `/key` in the chat. You can also set a variable such as `ANTHROPIC_API_KEY`, or put it in your project's `.env`. There is no TeXRA account. Requests go straight from your computer to the model provider.

## Use it in scripts

```sh
texra run --instruction "Find undefined symbols in main.tex and list them by section"
texra run annotate --input paper.tex        # mark what a referee would question
texra run prove --input Proofs/Basic.lean   # complete proofs in Lean
```

`texra run` never asks for approval, so commit your files first.

## More

- [Terminal guide](https://texra.ai/guide/texra-cli)
- [Put many agents on one problem](https://texra.ai/guide/agents)
- [Desktop app](https://texra.ai/guide/desktop) and [VS Code extension](https://texra.ai/guide/vscode), which share your tasks, keys and settings

If something is wrong, run `texra doctor`, open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues), or write to [contact@texra.ai](mailto:contact@texra.ai).

Licensed under [Apache-2.0](https://github.com/LionSR/TeXRA/blob/main/LICENSE).
