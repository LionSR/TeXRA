# TeXRA

TeXRA puts the AI subscriptions you already have on one hard problem, in your own files. ChatGPT, Grok, Claude Code and the rest can each take a part and read each other's work.

1. [**Install**](./installation.md) the desktop app, the VS Code extension or the terminal app.
2. [**Connect a model**](./installation.md#setting-up-api-keys) with a subscription or an API key. Connect several to use them together.
3. [**Ask your first question**](#quick-start). It takes about five minutes.

<AppShot
  name="society"
  :beats="5"
  :width="1240"
  :height="690"
  alt="The TeXRA desktop app: one task on the Yang–Mills mass gap, with groups of agents that started agents of their own. One group proved the easy case, one found the main argument wrong, and a new group starts on a new idea."
/>

<p class="hero-caption">An example task in the desktop app. Each group started agents of its own.</p>

## Ask your first question {#quick-start}

### Ask

Open any folder in the desktop app or VS Code, choose **New task**, and paste this:

```text
Is n² + n + 41 prime for every whole number n? Use three agents that do not see each other's work: one tries to prove it, one tries to refute it, and one computes. Then compare what they found.
```

In a terminal, run `texra` in the folder and paste the same text.

### Watch

The agents appear under your task. Select one to read what it is doing.

<AppShot name="first" :beats="4" :height="470" alt="The question about n² + n + 41 in the app: one agent proves, one refutes, one computes, and the answer is that it fails at n = 40." />

You should get a clear answer: it fails at n = 40, where the value is 1681 = 41 × 41.

### Push back

Send another message, while it works or after:

```text
Which n below 1000 give primes? Plot how the share changes with n.
```

### Use your own files

Name a file and say what must not change:

```text
Check every derivation in main.tex. Fix sign errors, and keep the notation and citations as they are. List what you changed.
```

The assistant edits files and runs commands without asking. Commit your files first, so that `git diff` shows every change and you can undo it.

## What do you want to do?

| I want to                             | Read                                       |
| ------------------------------------- | ------------------------------------------ |
| Use my subscriptions together         | [Models](./models.md)                      |
| Put many agents on one hard problem   | [Agents](./agents.md#large-teams)          |
| Keep working until a condition is met | [Long tasks](./agents.md#long-tasks)       |
| Check a derivation or find papers     | [Research](./research-tools.md)            |
| Prove a theorem in Lean               | [Lean 4](./lean.md)                        |
| Revise a draft or draw a figure       | [Writing](./writing.md)                    |
| Use Codex, Claude Code or Antigravity | [Coding agents](./agents.md#coding-agents) |
| Run several projects at once          | [Bot](./desktop.md#bot)                    |
| Build my own agents                   | [Worldline, the SDK](/worldline)           |

## Where your data goes

Requests go straight from your computer to the model provider you chose. They do not pass through our servers, whether you use a key or a subscription.

Keys are kept in `~/.texra/secrets/`. Only your user account can read the files, but they are not encrypted.

Two things do reach a server of ours: [Slack messages](./desktop.md#slack-privacy), if you connect Slack, and [anonymous usage counts](./configuration.md#usage-logging), which you can turn off. Usage counts never include your prompts or documents.

## The name

**Tex, the craft. Ra, the sun.**

_Tex_ is the Greek _technē_, craft, the word behind _technology_ and the typesetting system TeX. It also recalls the Latin _texere_, to weave, which Virgil uses for building ships.

_Ra_ is the sun god of ancient Egypt. Every night he sailed through the dark with a crew, past a serpent that tried to stop the sunrise.

Our logo is his name. Egyptians could write _Ra_ with one sign, ☉, and they often drew him with a red sun on his head, ringed by a golden cobra. Astronomers still use ☉ for the sun.

A hard problem is a long night too. You should not have to cross it alone.

## Get help

Read [Troubleshooting](./troubleshooting.md), open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues), or write to [contact@texra.ai](mailto:contact@texra.ai).
