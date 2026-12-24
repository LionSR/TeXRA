# Agents

Use more than one agent to work from several sides at once. Each can run on a different [subscription](./models.md).

```text
Try to prove Conjecture 2 with GPT, and to refute it with Grok. Have Claude Code test small cases. Then have each one look for the mistake in the others' work.
```

<AppShot name="script" :beats="4" alt="One conjecture in the app: GPT tries to prove it, Grok to refute it, Claude Code tests small cases, and Grok finds the gap in GPT's proof." />

You do not have to ask for agents. The assistant starts them when the work divides into parts. Select one to read its work.

## Large teams

Ask for groups, and each group starts its own agents:

```text
Work on this conjecture with six groups: literature, two different proof strategies, numerics, Lean, and one that tries to refute everything. Give each a lead that starts as many agents as it needs. Keep what is established in one shared file, and have the refuting group check a result before it goes in.
```

<AppShot name="society" :beats="5" :width="1240" :height="690" alt="One task in TeXRA, with groups of agents that started agents of their own." />

Each group can use a different subscription, and one script can start up to 1,000 agents. With API keys, [set a spending cap](#spending-limits) first. A subscription stops at its own limit.

## Long tasks

Say when it is done, and who should check:

```text
Prove every lemma in notes.tex and make the file compile. When you think it is done, have a new agent check each proof, and fix what it finds.
```

The assistant writes the script for this itself: who works, who checks, and how many rounds.

## Scripts

To run many agents at once, the assistant writes a short program. Only the answer returns to the conversation. You can read the program in the transcript:

```js
const files = ['sections/bulk.tex', 'sections/boundary.tex'];
const reports = await Promise.all(
  files.map((file) =>
    subagent(`Rederive every equation in ${file}. List errors.`, {
      system: 'You check derivations. Do not edit files.',
      tools: ['read_file', 'bash'],
      label: file,
    }),
  ),
);
return reports.map((report) => report.response);
```

::: details What a script can call

- `subagent(prompt, options)` starts an agent with the `system` text and `tools` you see here. The agent goes by its `label`, or by a star's name such as Vega if it has none.
- `self(prompt, options)` runs the assistant again. It knows the conversation, unless you pass `fork: false`.
- `program(name, options)` starts a [program](#programs).
- `tools.<name>(args)` calls any other tool the assistant has.

The first three also take `model`. A script stops after 60 minutes unless the assistant sets another limit. If it stops partway, ask the assistant to run it again: agents that finished are reused.

:::

## Programs

A program is a fixed procedure that you start by name:

| Program         | What it does                                   |
| :-------------- | :--------------------------------------------- |
| `annotate`      | Marks what a referee would question in a paper |
| `transcribe`    | Turns images, scans or audio into LaTeX        |
| `prove`         | Completes [Lean](./lean.md) proofs             |
| `lean-simplify` | Simplifies Lean proofs                         |
| `lean-search`   | Finds results in Mathlib and your project      |
| `blueprint`     | Writes a LeanBlueprint document                |

Ask for one in a chat, or name it in the terminal:

```bash
texra run annotate --input main.tex --instruction "Look for sign errors"
```

Programs edit your files in place, so commit first. You can [write your own](./customizing.md#your-own-programs).

::: details How to read the comments from annotate

They look like `\criticize{comment}{severity}{confidence}`. Severity runs from 0 (checked and correct) to 5 (invalidates a main claim). Confidence runs from 1 (a guess) to 5 (certain).

:::

## Scratch files

Each agent has a folder of its own for scripts, intermediate results and test builds, so they do not end up in your project. **Open task folder** in the task's menu shows them, under `scratch`. Under **Ask**, TeXRA still asks before each command, but not before an edit there.

The folder is deleted with the task. To keep a file from it, ask the assistant to move it into the project.

## Spending limits

Say it in your message: "spend at most $2 on each agent". The cap covers everything that agent starts, and can be passed by one reply.

::: details Limits you can change

- **Agents at once:** **Settings → Agents → Advanced**, up to 100 for each agent. `0`, the default, uses your CPU count. Agents that start agents have their own limit, so a whole task can run more.
- **Agents in one script:** 1000.

:::

## Waking up later

```text
Check the job again at 18:00. If it has finished, plot the results.
```

Keep TeXRA running and the conversation open. Otherwise the note is delivered when you next continue it.

## Coding agents

Codex, Claude Code and Antigravity can work in TeXRA with their own sign-in and billing.

1. Open **Settings → Plugins** and select the agent.
2. Choose **Install in terminal**, then **Sign in**.
3. Choose **Re-check**, and turn it on.

Then ask for it ("have Codex write the plotting script"), or choose it in the agent menu to give it the whole task.

::: warning
Under **Auto-approve**, the default, Codex has full access to your machine and Antigravity gets every request granted. Claude Code runs in its auto mode, which refuses actions beyond the task. Choose **Ask** to limit them.
:::

::: details Install from the terminal

**OpenAI Codex**

Install with `npm install -g @openai/codex`, or `brew install --cask codex` on macOS.
On Windows, use OpenAI's installer:

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
```

Sign in with `codex login`, then:

```bash
texra plugin enable texra:codex
texra chat --agent codex
```

For [Codex Cloud](#codex-cloud), sign in with ChatGPT, then:

```bash
texra plugin enable texra:codex-cloud
texra chat --agent codex_cloud
```

**Claude Code**

Install with `npm install -g @anthropic-ai/claude-code`,
`brew install --cask claude-code` on macOS, or
`winget install Anthropic.ClaudeCode` on Windows. TeXRA needs version 2.1.326 or
later: run `claude update` if yours is older. Sign in with `claude auth login`.
Without a sign-in, it uses an Anthropic API key from your environment or from
TeXRA.

```bash
texra plugin enable texra:claude-code
texra chat --agent claude_code
```

**Google Antigravity**

Install on macOS or Linux with:

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
```

On Windows, run
`powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"`. Run
`agy` once to sign in with your Google account, then:

```bash
texra plugin enable texra:antigravity
texra chat --agent antigravity
```

On Windows, use these commands and not npm, which leaves wrapper scripts that TeXRA cannot start. If TeXRA runs inside WSL, install the agent there too.

:::

::: details What each one may do under Ask

- **Codex** works in its workspace sandbox.
- **Claude Code** edits files. Other actions that would ask are denied.
- **Antigravity** edits files. Other requests are denied.

The assistant also asks you before it delegates to one.

:::

### Codex Cloud

Codex can also work in OpenAI's cloud instead of on your computer. Turn on **Codex Cloud** under **Settings → Plugins**, then ask for it ("have Codex Cloud check the numerics") or choose it in the agent menu.

- **It works from GitHub.** It gets the repository your project's `origin` remote names, without changes you have not pushed. A project that is not on GitHub gives it no files.
- **It can use a saved environment.** Give the assistant the ID of an environment you set up in Codex Cloud.
- **Its files stay in the cloud.** Only the answer comes back, so ask for the result or a patch in it. TeXRA keeps the thread's ID, and your next message continues the same thread.
- **Stop** also stops the agent in the cloud. If you stop its first turn, your next message starts a new thread.
- **If the connection drops**, it may keep working there. Send a message to continue the thread.

It needs Codex CLI 0.175.0 or later, signed in with ChatGPT. An API key does not work. Codex Cloud chooses the reasoning effort, and it cannot use TeXRA's tools, so it cannot be Bot or message your other conversations itself.

### Conversations that message each other

Any conversation can message another one, whichever agent runs each: ask Claude Code to "send this to the Codex session and use its answer". The message wakes an idle conversation, and a coding agent's answer comes back on its own.

It works between all projects open in TeXRA. A conversation can see the titles and status of tasks in your other open projects, not their contents, and TeXRA asks you before each message to another project, also under **Auto-approve**. The answer comes back without asking again.

To let a coding agent manage all your projects, choose it in [Bot](./desktop.md#bot), or run `texra chat --bot --agent codex`.
