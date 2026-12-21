# Agents

You talk to one assistant. Describe the task and name the files. The assistant
does the work itself, or splits it among helper agents and programs and checks
what they return. You do not have to pick a mode.

## Helper agents

Helpers suit work that divides into independent parts, such as checking each
section of a paper or testing a conjecture in several ways. The assistant
usually decides this, and you can ask for it:

> Check every derivation in the appendices. Use one helper per appendix, and a
> second helper to recheck anything the first one flags.

Each helper gets its own instructions and only the tools the assistant gives
it. It does not see your conversation. It appears under your task with its own
transcript, and its result goes back to the assistant.

Under **Auto-approve**, the default, helpers work without asking. Under
**Ask**, a helper starts without asking, and its shell commands and file edits
ask you. The policy is in **Settings → General → Approval**, or `/approval` in
the terminal.

For work that should be a conversation of its own, ask for a new task. It joins
your task list, keeps running if you stop the first one, and its answer stays
there for you.

To keep the assistant from starting helpers, programs and tasks, turn off
**Multi-Agent Workflow** under **Settings → Plugins**, or in `/plugins`.

## Scripts

When the steps are known in advance, the assistant writes a short JavaScript
script that runs helpers in parallel and combines their results. You can ask
for one, and read its source in the transcript. For example:

```js
const files = ['sections/bulk.tex', 'sections/boundary.tex'];
const reports = await Promise.all(
  files.map((file) =>
    subagent(`Rederive every numbered equation in ${file}. List the errors.`, {
      system: 'You check derivations. Do not edit files.',
      tools: ['read_file', 'bash'],
      label: file,
    }),
  ),
);
return reports.map((report) => report.response);
```

- `subagent(prompt, options)` starts a helper with the `system` text and
  `tools` you see here.
- `program(name, options)` starts a [program](#programs).
- `self(prompt, options)` runs the assistant again. By default it knows the
  conversation so far. With `fork: false` it starts fresh, which suits an
  independent check.
- `tools.<name>(args)` calls any other tool the assistant has.

`subagent`, `program` and `self` also take `model`, so you can ask for a check by a different model.

A script can run in the background while the assistant continues. If a script
stops partway, ask the assistant to run it again. Helpers that finished are
reused when their prompt, options and files have not changed.

## Large teams

For a hard problem or a whole direction, ask for groups. The assistant starts a lead for
each group, and each lead starts its own members:

> Work on this conjecture with six groups: literature, two different proof strategies,
> numerics, Lean, and one that tries to refute everything. Give each a lead that starts
> as many agents as it needs. Keep what is established in one shared file, and have the
> refuting group check a result before it goes in.

- **They can talk.** Any agent can send a message to another one in the project. It is
  read after the current turn. Agents with the file tools can also share files.
- **They can use different models**, so each group gets the one that suits its work.
- **Set a spending cap first.** A large team can use a lot of tokens in a short time. See
  [Spending limits](#spending-limits).

## Goals

A goal keeps the assistant working in rounds until a condition you can check is
met.

1. Set the approval policy to **Ask**. Under **Auto-approve**, a plan is
   accepted without showing you the card that starts a goal.
2. Ask for a plan with a clear stopping condition, such as "every lemma in
   `notes.tex` has a complete proof and the file compiles".
3. On the plan card, check the budget and choose **Run as goal** (`r`).

When a round claims to be done, a judge checks the claim. The judge is the same
assistant started fresh, without the conversation in which the work was done.
It derives the requirements from the objective, checks each one, and marks it
verified, failed or unverified. If any failed, the next round gets those
findings.

The goal finishes when no requirement failed. Unverified requirements do not
block it, so read them in the final report. It pauses when it needs you, when a
round or the judge fails, or when it reaches its budget.

**Run as goal** approves shell commands inside the goal. File edits still ask.
In the terminal, `a` starts the goal and approves edits and agent work too.

## Programs

A program is a fixed procedure that you start by name. These are the built-in
ones:

| Program         | Give it                                     | What it does                                                                                                                             |
| :-------------- | :------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------- |
| `annotate`      | LaTeX files                                 | Adds referee comments to the files as `\criticize{comment}{severity}{confidence}`, then reports any file where other text changed.       |
| `transcribe`    | Images, scans or audio                      | Writes a new LaTeX file, `transcript.tex` unless you name another. Needs a model that accepts the media.                                 |
| `prove`         | `.lean` files                               | Completes the proofs, then reports errors, `sorry` and new axioms found by Lean.                                                         |
| `lean-simplify` | `.lean` files                               | Simplifies proofs toward Mathlib style, with the same check as `prove`.                                                                  |
| `lean-search`   | A statement or question, files are optional | Finds existing results in Mathlib and your project, and says what is missing.                                                            |
| `blueprint`     | The blueprint's `.tex` files                | Writes or updates a LeanBlueprint document, then runs `leanblueprint web` and `leanblueprint checkdecls`. Needs the `leanblueprint` CLI. |

In a chat, ask for one: "run annotate on `main.tex` and look for unjustified
limits". In the terminal, name it:

```bash
texra run annotate --input main.tex --instruction "Look for unjustified limits"
texra run transcribe --input page1.jpg --input page2.jpg
```

`texra run` needs at least one `--input` for every program and approves
everything the program does. Programs edit your files in place, so commit
first.

In `\criticize`, severity runs from 0 (checked and correct) and 1 (cosmetic) to
5 (invalidates a main claim), and confidence from 1 (a guess) to 5 (certain).

For the Lean programs, see [Lean](./lean.md). To write your own, see
[Customizing](./customizing.md#your-own-programs).

## Spending limits

- **Helpers and programs:** ask for a cap in your message, such as "spend at
  most $2 on each helper". A cap covers everything that helper starts. It is
  checked after each model reply, so the total can go slightly over.
- **Goals:** the default budget is $5. Ask for another amount when you ask for
  the plan, or set `texra.goal.maxCostUsd` in your own
  [configuration file](./configuration.md). `0` means no limit. The budget is
  checked between rounds, so the last round can exceed it.
- **Agents at once** (**Settings → Agents → Advanced**, or `/config`) limits how many
  helpers each agent runs in parallel, up to 100. Helpers that start helpers have their
  own limit, so a whole task can run more. `0`, the default, uses your CPU count.
- A script can start at most 1000 helpers, and stops after 60 minutes unless
  the assistant sets another limit.

## Waking up later

The assistant can schedule its own next turn, for example to look at a cluster
job in two hours:

> Check the job again at 18:00. If it has finished, plot the results.

The note waits with your queued messages, where you can cancel it. The
conversation has to stay open in a running TeXRA. If it is closed when the time
comes, the note is delivered when you next continue the conversation. Stopping
the task cancels the note. A one-shot `texra run` cannot wake up later.

## Coding agents

Codex, Claude Code and Antigravity can work in TeXRA with their own sign-in and
billing. All three are off by default.

1. Open **Settings → Plugins** and select the agent.
2. If it says **Needs setup**, choose **Install in terminal**, then **Sign in**.
3. Choose **Re-check**, and turn the plugin on.

In the terminal, install and sign in with the commands below, then turn the
agent on with `/plugins` or `texra plugin enable`.

You can use a coding agent in two ways:

- **Delegate to it.** Ask the assistant: "have Codex write the plotting
  script". Its work appears as a separate run and the result returns to the
  assistant. This is not available in a one-shot `texra run`.
- **Give it the whole task.** Choose it in the agent menu under the new-task
  box, or pass `--agent` to `texra chat`, `texra run` or `texra tasks start`.
  The coding agent then uses its own tools and needs no TeXRA model or API key.

How much it may do follows your approval policy:

| Agent       | Under Ask                                            | Under Auto-approve                               |
| :---------- | :--------------------------------------------------- | :----------------------------------------------- |
| Codex       | Works in its workspace sandbox                       | Full access to your machine                      |
| Claude Code | Edits files, other actions that would ask are denied | Auto mode, which refuses actions beyond the task |
| Antigravity | Edits files, other requests are denied               | Every request is granted                         |

Under **Ask**, the assistant also asks you before it delegates to one.

On Windows, Codex and Claude Code must be native programs. Use the commands
below, because an npm install leaves only wrapper scripts that TeXRA cannot
start. If TeXRA runs inside WSL, install the agent there too.

### OpenAI Codex

Install with `npm install -g @openai/codex`, or `brew install codex` on macOS.
On Windows, use OpenAI's installer:

```powershell
powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"
```

Sign in with `codex login`, then:

```bash
texra plugin enable texra:codex
texra chat --agent codex
```

### Claude Code

Install with `npm install -g @anthropic-ai/claude-code`,
`brew install --cask claude-code` on macOS, or
`winget install Anthropic.ClaudeCode` on Windows. Sign in with `claude login`.
Without a sign-in, it uses an Anthropic API key from your environment or from
TeXRA.

```bash
texra plugin enable texra:claude-code
texra chat --agent claude_code
```

### Google Antigravity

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

### Bot with a coding agent

A coding agent can also run Bot, which manages tasks across your projects.
Choose the agent in **Bot** in the [desktop app](./desktop.md), or add `--bot`
in the terminal:

```bash
texra chat --bot --agent codex
```

You confirm each project change, new task and message it proposes, even under
**Auto-approve**.
