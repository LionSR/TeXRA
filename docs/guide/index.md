# TeXRA

TeXRA is an open-source workspace for theoretical research, on the desktop, in
VS Code and in the terminal. Describe a problem in plain words and pick the
model you prefer. TeXRA gives it your files, Wolfram, Lean 4 and LaTeX.

<TaskHero />

<p class="hero-caption">The assistant checking a lemma in the desktop app. Select a tool call to see the file it touched.</p>

## Get started

1. [**Install**](./installation.md) the desktop app, the VS Code extension or the CLI.
2. [**Connect a model**](./installation.md#setting-up-api-keys) with an API key or a subscription.
3. [**Run a first task**](./quick-start.md) on one of your own files.

The three apps share your settings, credentials and task history. On macOS and
Linux, a task you start in one keeps running after you close it, and you can
follow it from another.

## What to ask for

| Task                                | Guide                                                      |
| ----------------------------------- | ---------------------------------------------------------- |
| Check a derivation or a calculation | [Research tools](./research-tools.md)                      |
| Prove or formalize in Lean 4        | [Lean 4 proofs](./lean.md)                                 |
| Search the literature               | [Research tools](./research-tools.md)                      |
| Mark what a referee would question  | [Programs](./programs.md#annotate)                         |
| Revise a draft and see the changes  | [Polish a draft](./workflows/polish-a-draft.md)            |
| Draw a figure                       | [TikZ figures](./tikz-figures.md)                          |
| Split a large job across agents     | [Multi-agent workflows](./multi-agent-workflows.md)        |
| Keep several projects moving        | [Bot in the desktop app](./desktop.md#layout-and-projects) |

## Privacy and data handling

**Personal API keys.** API calls go directly from your machine to the selected
model provider without passing through TeXRA servers. Your API keys go only
to the provider endpoint.

**[Slack in TeXRA Desktop](./desktop.md#slack).** When you connect Slack,
Slack sends channel events to TeXRA Cloud for channels the bot joins.
TeXRA Cloud relays your requests, replies, searches and shared files.
Your computer runs the task and sends relevant Slack context, including
nearby channel messages, to your chosen model provider.

**Provider subscriptions** (ChatGPT, Grok, Kimi Code, and the GLM Coding Plan).
Requests go directly from your machine to the provider. Connect ChatGPT
or Grok under **Settings → Models → Subscriptions** or use `/login` in the
CLI. In the **Coding plans** section, enter a Kimi Code or GLM key. For
GLM, enable plan tracking only when your key is covered by the plan.

In all modes, API keys are stored locally in `~/.texra/secrets/` (shared across
the extension, desktop app, and CLI, with owner-only file permissions; not
keychain-encrypted). You can also supply them via environment variables or a
`.env` file in your project.

## Support

Issues and feature requests: [GitHub](https://github.com/LionSR/TeXRA).
Contact: [contact@texra.ai](mailto:contact@texra.ai).
