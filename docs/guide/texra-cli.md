<script setup>
import CliChatHero from '../.vitepress/components/CliChatHero.vue';
import CliSubagentsHero from '../.vitepress/components/CliSubagentsHero.vue';
import ConfigPrecedenceStack from '../.vitepress/components/ConfigPrecedenceStack.vue';
</script>

# TeXRA CLI

The TeXRA CLI provides the `texra` command for running TeXRA in the terminal,
supporting interactive chat, long-running autonomous tasks, and
[programs](./programs.md) on your project. It is published to npm as [`@texra-ai/cli`](https://www.npmjs.com/package/@texra-ai/cli).

## Install

Install the CLI globally from npm (requires Node.js 22.22.2 or later in 22.x, or Node.js 24.15 or later):

```bash
npm install -g @texra-ai/cli@preview
```

Or with [Homebrew](https://github.com/texra-ai/homebrew-tap) on macOS and
Linux, which installs Node.js for you if needed:

```bash
brew install texra-ai/tap/texra
```

Verify the command:

```bash
texra --help
texra version
texra config
```

If you run `texra` without a connected model, the chat opens with a
**Connect a model** panel where you can sign in with a ChatGPT or Grok
subscription or add a provider API key. Any message typed before connecting is
sent once authentication completes.

For a guided first run, run `texra setup`. It guides you through signing in
(with a ChatGPT or Grok subscription, or an API key), checks your environment,
and starts your first task:

```bash
texra setup
```

To work on an Overleaf or ShareLaTeX project, clone it into a local directory
by URL, Git URL, or 24-character project ID:

```bash
texra clone <project> ./project
```

## Running programs

`texra run <program>` runs one of the [programs](./programs.md) over `--input`
files, without a chat: `annotate` and `transcribe` for LaTeX, and the Lean
programs `prove`, `lean-simplify`, `blueprint` and `lean-search`. Every
program works on the project's files in place and needs at least one
`--input`. Run one from a project directory:

```bash
texra run annotate --input paper.tex --instruction "Read as a first-time reader" --print
```

Progress is written to stderr and the final reply—the verification result and
the helper agent's report—is written to stdout. Programs edit the input files
in place rather than creating separate output files, so `git diff` shows the
changes.

The instruction specifies what the program should do, such as the reviewer
perspective `annotate` should apply. Pass it with `--instruction <text>` or
`--instruction-file <file>`. When both are set, the file contents are passed
first:

```bash
texra run annotate --input paper.tex --instruction "Check every derivation in Section 3"
texra run annotate --input paper.tex --instruction-file notes.md
```

Supported media files passed with `--input` are attached to the model instead
of being read as text. Audio transcription requires a model with native audio
support:

```bash
texra run transcribe --input recording.m4a --instruction "Write talk.tex" --model google/gemini-4-neon --print
```

You can combine text and media with repeated `--input` flags. Pass read-only
context files with repeated `--context` flags: the program reads them and
does not change them.

```bash
texra run annotate --input appendices.tex --context Draft0.tex --context refs.bib
```

Pass multiple inputs with repeated `--input` flags, a directory, or a glob.
Directory inputs expand recursively to `.tex` files:

```bash
texra run annotate --input Draft0.tex --input appendices.tex
texra run annotate --input 'sections/**/*.tex'
```

JSON and NDJSON output contain the run's `runId`, canonical `outcome`, and
`output.response` (the program's reply). To polish or rewrite a document
headlessly, pass the instruction to `texra run`:

```bash
texra run --instruction "Polish paper.tex for clarity; keep the math. Compile it with latexmk." --print
```

`texra run` asks nobody: every shell command, file edit, tool call, plan and
helper agent it needs is approved, as under **Auto-approve**, even when your
approval policy is **Ask**. It takes no `--approval-policy`, and
`TEXRA_APPROVAL_POLICY` does not apply to it. A question the assistant asks
you is declined, and it carries on without an answer; trusting a plugin's
native code is refused. To review each command and edit, use `texra chat`
under **Ask**.

Final run result objects report the terminal state in `outcome` and identify
the run with `runId`. A `texra run` result also records the plugins it ran
with: `plugins` lists the installed plugins that loaded when it started or
resumed, enabled and trusted (`name`, `source`, and for a fetched plugin its
`ref` and pinned `commit`). The tools available to a run can change between
model requests when a plugin is enabled or disabled; each change is recorded
in the run history.

### NDJSON contract, version 4

Every `--output-format ndjson` line is one JSON object whose first key is
`kind`, followed by the record's own fields, a `ts` timestamp, and
`contract: 4` (the 1.0 contract version):

- `kind: "progress"` wraps a display event, with `event` set to the
  event's `type` (`run.start`, `run.activate`, `run.end`, `usage`,
  `tool.start`, `run.description`, `run.removed`, etc.) and `payload`
  containing the remaining fields:
  - **Identity & outcomes:** Run events identify their run via
    `payload.aggregateId` (plugin-owned events use a `plugin:` key instead).
    Parent edges appear on `run.start` as `payload.parent`; terminal outcomes
    appear on `run.end` as `outcome`. Read the output from the result record.
    The progress event can include a short `preview` of a child’s reply.
    The full response, files and structured result stay in the result record.
  - **Spend:** Each `usage` event represents one priced model turn, so total
    run spend is the sum of its `usage` events.
  - **Turns & scripts:** Run turns appear as `run.position` events: a turn
    starts at `turn.begin`, and `waiting` marks a run waiting for input (at
    a turn's end, and also when a fork opens or an idle run resumes). Tool
    calls made inside a script include a
    `stageId` matching the enclosing `script` card's `logId`, which finishes
    with its own `tool.end` event.
  - **Live children (`event: "run.children"`):** The only synthetic progress
    event (with no underlying session row) reports a parent run's active child
    runs as `{ runId, children }`, where each entry contains `childRunId`,
    `identity`, `agentName`, and `status` (`running`, `waiting`, or `ready`
    before first activation). Completed child runs are removed from this list
    and emit their outcome in a `run.end` event.
- `kind: "agent-result"` and `kind: "result"` contain the run result described
  above under `result`, along with `runId`.
- History records (`history-entry`, `history-detail`) contain the run's
  `outcome` (`completed`, `cancelled`, `failed`, or `null` when none was
  recorded) and a separate `continues` boolean indicating whether
  `texra resume` can continue the run.

## Authentication

Model calls use your provider API keys or an existing provider subscription.
TeXRA does not require a TeXRA account.

**Provider API keys.** Set the environment variable for the
provider you want to use (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
`GOOGLE_API_KEY`, …), then run the CLI normally:

```bash
export ANTHROPIC_API_KEY=sk-…
texra run annotate --input paper.tex
```

Claude Max/Team and ChatGPT Pro/Business plans also include monthly API credits
usable with a standard Anthropic or OpenAI API key; see
[Getting API keys](./installation.md#setting-up-api-keys).

Every task in a project reads that project's `.env` file. An API key set in a
terminal session (`OPENAI_API_KEY=… texra chat`) is forwarded to tasks started
from that terminal, including tasks executed in the background service.

**Provider subscriptions.** Kimi Code has a separate key. GLM uses the same key
setting for both billing methods. Enable the GLM Coding Plan in `/login`
only for a key covered by the plan. A ChatGPT or Grok (xAI)
subscription can authenticate model calls in place of an API key:

```bash
texra auth chatgpt login    # OpenAI models through your ChatGPT plan
texra auth grok login       # Grok models through an xAI subscription
```

Inside a chat, `/login` manages the same settings: you can sign in or out and
choose which subscription is used for each provider's models, and
`/login status` prints the billing method for each model.

**CI pipelines.** Headless pipelines cannot sign in interactively. Store the
provider API key as a CI secret and export it in the pipeline environment.
With a provider key set, `texra run …` requires no additional credentials.

Sign in to a provider subscription with `texra auth <provider> login`:

```bash
texra auth chatgpt login              # browser sign-in; adds an account
texra auth chatgpt login --no-browser # print the loopback sign-in URL
texra auth chatgpt status             # every account, and the one in use
texra auth chatgpt use work@example.com
texra auth chatgpt logout             # the account in use, or name one
texra auth chatgpt login --account work@example.com  # sign in to it again
texra auth chatgpt remove work@example.com           # forget a signed-out account
texra auth grok login                # device code: approve from a browser on any device
```

`texra auth grok` supports the same subcommands. Name an account by its email,
or by the key `status` prints when two accounts share an email (one ChatGPT
account in two workspaces).
`--no-browser` still uses a local callback server.
Open the printed URL in a browser that can reach the terminal session; SSH and
container sessions may need callback port forwarding.

ChatGPT sign-in is OpenAI's "Sign in with ChatGPT" for open-source agents, and
it is browser-only: OpenAI returns the sign-in to `127.0.0.1` on the machine
running TeXRA, and `--device` signs in through the browser too. On SSH, WSL2
or a container, forward port 1455 from the machine with the browser. On the
consent page, allow TeXRA to use your ChatGPT plan; without it, sign-in stops
with an error. ChatGPT plan usage is shown in ChatGPT's own settings.

Grok sign-in prints a short device code and a verification URL. Open the URL
in a browser on any device and approve the code. The same flow works from SSH,
WSL2, and containers.

Run `texra doctor` at any time to see which dependencies are detected and which
models the CLI can reach with the current credentials.

## Interactive chat

`texra chat` opens an interactive chat in the terminal. It streams
reasoning, tool calls, and diffs, and writes to the same run history as the VS
Code extension. Running bare `texra` in a terminal opens this same session.
While a run is in progress, pressing `Enter` sends your message at the next
model step, while `Shift-Tab` queues it until the end of the current turn.

<CliChatHero />

<p class="hero-caption">A <code>texra chat</code> session streams reasoning and tool calls inline, shows diffs as the agent edits, and lists its key hints at the bottom.</p>

```bash
texra chat                                      # default model
texra models list --agent codex                 # the coding agent's model choices
texra chat --agent claude_code                   # use your Claude Code login
texra chat --agent codex --bot                  # manage projects and tasks
texra chat --model deepseek/deepseek-flash@high # override the session model and effort
# one headless answer for scripts and CI
texra run --input main.tex --instruction "Check the proof of Lemma 2." --print
```

For a coding agent, enable its plugin first, for example
`texra plugin enable texra:codex`. The chat uses your CLI login without
a separate TeXRA API key. `texra models list --agent codex` shows the
same model choices as the desktop picker. A specific model ID goes in
`--model`. Use `--bot` in an interactive chat to
review project and task changes in this terminal. See
[Bot with a coding agent](./agent-integrations.md#bot-with-a-coding-agent)
for the plugin names, available tools and permissions.

Slash commands inside the session:

- `/login`: sign in and choose which provider subscriptions authenticate their models (`/login status` prints how each model is billed).
- `/approval`: set the approval policy and revoke grants given with `a` on an approval card (`/status` lists active grants).
- `/config`: open settings and integrations.
- `/model` lists the current agent’s models. Choose one between replies to use it on the next turn. Native TeXRA conversations can switch models within the same provider.
- `/effort` lists the reasoning levels for the selected model. For coding agents, the choice applies to this conversation.
- `/skills`: list available skills and apply one to your next request.
- `/resume`: restore a stored execution (`/resume all` continues every interrupted task).
- `/rename <title>`: rename the focused task.
- `/help`: list every slash command, including `/models`, `/key`, `/status`, `/plan`, `/plugins`, `/compact`, `/fork`, `/clear`, and `/exit`.
- `/tasks`: list tasks running in the [background service](#background-service) across every project. Pick a task to follow it live. While another window or terminal controls the task, the transcript is view only. Once that client exits, Enter sends a follow-up and approval requests appear inline. Esc detaches while the task keeps running.

`texra chat` requires an interactive terminal. For scripts and CI, use `texra run [program]` with `--print` or `--output-format json|ndjson`:

- **With no program name**, the assistant takes one instruction (`--instruction`, `--instruction-file`, or both; required) with optional `--input` and `--context` files, and prints its answer. With `--agent claude_code`, `--agent codex` or `--agent antigravity`, that installed coding agent answers instead, on its own sign-in and with its own tools ([Agent integrations](./agent-integrations.md)).
- A **program** runs over `--input` files (required), edits them in place, and prints its reply. Passing a name that is not a program prints the available program names.
- Either way, nothing waits for an answer: `texra run` approves every command and edit, whatever your approval policy ([Running programs](#running-programs)).

## Helper agents

For larger tasks, the assistant can delegate subtasks to specialized helper
agents, invoke programs, or run them in parallel as a scripted
[multi-agent workflow](./multi-agent-workflows.md):

```bash
texra run --instruction "Profile scripts/simulate.py, then speed up its hot loops without changing its results" --print
```

<CliSubagentsHero />

<p class="hero-caption">Helper agents stream below the assistant as numbered rows. Focus any helper agent to view its own transcript.</p>

Focusing a helper agent shows only its own transcript, which persists across sessions and can be resumed where it left off.

## Skills

Skills are reusable instruction folders the assistant can apply to a request.
Enable **Enable skills for agents** (`texra.skills.enabled`) via `texra config`
or **Settings → Agents → Skills**. List available skills or attach extra folders
with `--source` (`-s`, repeatable):

```bash
texra skills list
texra run annotate --input paper.tex --source ~/my-skills
```

Imported skill folders (`.agents`, `.claude`, `.codex`, `.gemini`) start disabled
by default; toggle them under `texra config` → Skills or **Settings → Agents →
Skills** (`texra.skills.disabledSources`). Project skills are stored in
`.texra/skills/` and override user skills (`--source` overrides both). In chat,
pick a skill with `/skills`.

### Plugins

Built-in plugins have names like `texra:codex`. The built-in list shows
the current switches, the names accepted by `--agent`, and the tools
each plugin declares. The MCP row shows what a plugin can share with a
coding agent in Bot. Availability also depends on the active session.

```bash
texra plugin list --built-in
texra plugin show texra:bot
texra plugin enable texra:codex
```

TeXRA installs plugins published for Claude Code and Codex. It reads the
plugin's manifest (`.claude-plugin/plugin.json` or `.codex-plugin/plugin.json`)
and adjacent directories: skills from `skills/`, commands from `commands/`,
agents from `agents/`, MCP servers from `.mcp.json`, plus any paths declared in
the manifest. A plugin can also include [programs](#programs-in-a-plugin) for
TeXRA in `programs/` and a native `harness.mjs` entry that adds in-process
tools, layers, or prompt sections once explicitly trusted at its file digest.
In chat, `/plugins add` installs
a plugin interactively, and the assistant can also list, install, or toggle
plugins (always prompting you before trusting, disabling, or removing one)
through the `plugin_manager` tool.

```bash
texra plugin install github.com/LionSR/AgenticPublicationProtocol
texra plugin install github.com/<owner>/<repo>@v1.0.0
texra plugin install https://example.org/plugins.git --ref main
texra plugin install ./my-plugin
texra plugin show paper-protocol
texra plugin enable paper-protocol
texra plugin list
texra plugin update
texra plugin disable paper-protocol
texra plugin remove paper-protocol
```

An installed plugin remains disabled until you enable it:

- **Trust on enable**: `texra plugin enable` shows what the plugin declares (skills, commands, agents, and each MCP server's command line) and asks you to trust it. Trust covers that version, every file in the plugin folder, and the MCP servers' commands, arguments, and environment values. External binaries a server runs (such as `node`) are trusted by path, size, and modification time. If any covered file or setting changes, the plugin stops loading until you re-enable and re-trust it.
- **Names and unsupported features**: A plugin's name uses lowercase letters, digits and single hyphens, at most 32 characters, and cannot be `own`, which is reserved for [agent-authored programs](#agent-authored-programs). Plugins with LSP servers cannot be enabled yet; output styles and apps are not loaded.
- **Hooks**: Claude Code hooks run as processes in the project folder. A `Stop` hook that blocks (`decision: "block"`, or exit code 2) continues the task for one extra turn using its reason as the next instruction, even under `texra run`. The stop after that turn passes `stop_hook_active: true` and cannot block again.

Once enabled and trusted, a plugin's components load under its namespace:

- **Names**: Skills, commands, agents and programs become `<plugin>:<name>`, and MCP tools are offered to top-level chat runs as `mcp__plugin_<plugin>_<server>__<tool>`.
- **Tool inheritance**: The assistant starts a plugin agent by name with the `subagent` tool. One that lists `tools` receives exactly those. One that omits `tools` receives the file, shell and web tools and, as a top-level run does, the tools the enabled plugins add, including installed plugins' MCP tools.
- **Runtime changes** take effect for skills, programs, and MCP tools at the next model request. TeXRA rejects calls to removed tools and keeps earlier history. Each MCP server runs in its own process in the plugin folder, with tool calls approved like shell commands.
- **Native modules** load once, when a launch or step first reads the plugin table. TeXRA runs a copy of each enabled, trusted `harness.mjs` and reports any that fail to load. Stopping the run leaves the load in progress. Restart the host process to pick up later changes, including disabling or removing a plugin.

Fetched plugins are stored in `~/.texra/v1/global-storage/plugins/<name>/`, pinned to the resolved commit. `texra plugin update` re-fetches the branch or tag and pins the new commit. If removal fails to delete a fetched plugin's folder, run `texra plugin remove` again.

Local folders stay in place. Edits require renewed trust. For a local plugin, `texra plugin remove` only unregisters it.

A repository with a marketplace file (`.claude-plugin/marketplace.json` or `.agents/plugins/marketplace.json`) and no plugin manifest installs the plugin it lists; if it lists several, pass `--plugin <name>` (repeatable), also after the source in `/plugins add` and in **Settings → Plugins → Add plugin**. <!-- guidance-refs-ignore -->

The CLI, VS Code extension, and desktop app share installed plugins and trust decisions. In the extension and desktop app, manage them under **Settings → Plugins**.

#### Programs in a plugin

Plugins can also contain custom programs: a folder with a manifest and a
`programs/` directory is sufficient. Each `programs/<name>.js` file defines a
program invoked as `<plugin>:<name>`:

```js
// my-programs/programs/todo-list.js
export const description = 'List the TODO lines of each input file.';
export const uses = ['read_file'];

export default async (args, { inputFiles }) => {
  const found = [];
  for (const file of inputFiles) {
    const { output } = await tools.read_file({ path: file });
    for (const line of output.split('\n'))
      if (line.includes('TODO')) found.push(file + ': ' + line.trim());
  }
  return found.join('\n') || 'No TODO lines.';
};
```

```bash
mkdir -p my-programs/.claude-plugin
echo '{ "name": "my-programs", "version": "0.1.0" }' > my-programs/.claude-plugin/plugin.json
texra plugin install ./my-programs
texra plugin enable my-programs
texra run my-programs:todo-list --input paper.tex
```

- **Header declarations:** Each file must begin with `export const description = '...';` (single line, at most 300 characters) and `export const uses = ['...'];`, in either order. Both must be quoted literals ending in `;`, with only comments before or between them. TeXRA parses them statically without executing the file; a computed value, template string, or leading statement causes that file to be rejected while the plugin's other programs still load. (`uses` is named this way so it does not shadow the `tools` object inside the sandbox.)
- **Program body:** The default export is `async (args, launch) => result`, where `launch` provides `instruction`, `inputFiles`, `contextFiles`, and `mediaFiles`, and the return value becomes the program's output. It runs in the same QuickJS sandbox as model-written scripts, without filesystem, network, or timer access, and can invoke only the tools listed in `uses` (`tools.<name>(...)`, plus `subagent(...)` and `program(...)` when listed). It may also `import` built-in modules and programs from enabled plugins.
- **Naming:** The filename is the program name (lowercase letters, digits and single hyphens, at most 64 characters). TeXRA does not follow symbolic links inside `programs/`.
- **Trust and approvals:** `texra plugin enable` lists each program with its description, declared tools, and any rejected files. A program can only invoke the tools in `uses`, and unlike built-in programs, those tools are unavailable while the plugin providing them is disabled. Individual calls that require approval (shell commands, file edits) follow your approval policy, while agents and programs launched by a trusted plugin program are not re-prompted one by one. Editing any file in the plugin withdraws all of its programs until you re-enable and re-trust it.
- **Discovery:** `texra plugin list` and **Settings → Plugins** list a plugin's programs; `texra run <plugin>:<name>` starts one directly, and the program is exposed to the assistant alongside the built-in programs.

#### Agent-authored programs

The assistant can also author reusable project programs. Any file it writes at `programs/<name>.js` in the project's memory folder becomes available as `own:<name>` on the next step without restarting or installing, and persists across conversations in the same project. It uses the same header declarations and default export as a plugin program, and can also be started directly with `texra run own:<name> --input paper.tex`.

- **Storage:** These files are stored in the project [memory](./memory.md) directory alongside saved notes rather than in your repository, so they are not included when cloning a repository. The Memory tab's **Open this project's memory folder** reveals the files; delete one to remove its program. Self-written programs load even when memory is switched off (that setting controls only whether chats receive memory folders and their indexes).
- **Trust and approvals:** Self-written programs run in the same sandbox with only the tools listed in `uses`, subject to plugin switches and your approval policy. Unlike plugin programs, every helper agent or nested program they start still prompts for approval. No plugin may use the reserved name `own`.
- **Listing:** The first 20 self-written programs are listed to the assistant by name; any beyond that can still be invoked by name. Malformed files are rejected individually without blocking the rest.

## Shell completion

TeXRA can print completion scripts for Bash, Zsh, and Fish:

```bash
texra completion bash >> ~/.bashrc
texra completion zsh > "${fpath[1]}/_texra"
texra completion fish > ~/.config/fish/completions/texra.fish
```

Restart the shell, or source the file you updated. Completion includes
subcommands, flags, enum values such as `--output-format text|json|ndjson`,
and model names for `--model <TAB>`.

Model completion calls back into `texra models list`. Disable that dynamic
lookup in slow shells with:

```bash
export TEXRA_COMPLETION_DYNAMIC=0
```

## Task history

TeXRA stores every task in the project task store. List recent tasks:

```bash
texra history list
texra history list --limit 10        # only the most recent tasks (alias: -n)
texra history list --output-format ndjson
```

Text output prints one tab-separated row per task, with no header line:

```text
<id>    <timestamp>    <name>    <status>    <title>
```

The name is the task's label (a program's name or the chat label), and the
title is the one `/resume`, `texra tasks list` and the windows show: the one
you gave the task, else the generated one, else the name.

The NDJSON form is stable for scripts under the version 4 contract above.
Each line has kind `history-entry` and contains the same task entry object used
by JSON output, with the terminal `outcome` set to `completed`, `cancelled`, or
`failed` (`null` when none was recorded), the `title` the text row shows, and a `continues` boolean indicating
whether `texra resume` can continue it. The text status column matches the Tasks view (`Completed`, `Stopped`, `Failed`, `Interrupted`, …), plus `(can continue)` or `(can resume)` when resumable.

Inspect, export, or delete tasks:

```bash
texra history show <id>                  # summary (--full for full conversation)
texra history show <id> --export html    # export standalone HTML or Markdown (md)
texra history delete <id>                # delete one task (--all --yes deletes all)
texra doctor --prune-storage             # review and remove orphaned project stores and corrupt backups
```

Continue a stored task on its saved model:

```bash
texra resume <id>
texra --resume <id>
```

How `texra resume` handles each kind of run:

- **Interactive chats:** Reopens in the interactive chat UI ready for your next message. Without a TTY, it exits with a usage error directing non-interactive callers to `texra run`.
- **One-shot `texra run` tasks:** If stopped mid-turn, resumes in chat to finish that turn. Once ended, `texra resume` exits with code 2 and suggests `texra history show <id>` or `texra resume <id> --fork`.
- **Program runs:** Resumes headlessly under the original execution ID and applies `--print`, `--output-format`, and `--no-input`.
- **Approval policy:** A resumed run keeps its original approval policy (passing `--approval-policy` prints a notice that it does not apply to the resumed turn, though new messages in chat use it). A program started by `texra run` resumes under the Auto-approve it was started with.
- **In-chat commands:** Inside `texra chat`, `/resume` lists recent tasks by title, `/resume <id>` continues one, `/resume all` continues every interrupted task, and `/rename <title>` renames the focused task. A missing or malformed ID exits with code 2.

Fork a conversation as you continue it:

```bash
texra resume <id> --fork               # create a new task branched from the conversation
```

Inside the chat, `/fork` creates a new task branched from the current
conversation while keeping the original task available in `/resume`.

A fork copies the conversation state from the end of its last turn without
modifying the original task. Forking continues in an interactive chat, so it
requires a terminal, and a program run cannot be forked.

When `texra chat` opens, interrupted tasks remain paused until you resume them with `/resume` or `/resume all`. `texra run` also does not auto-resume interrupted tasks.

If another TeXRA process still holds the lock on a task, `texra resume` fails and reports that process's PID and host. If the original process is no longer running and cannot be verified (for example, on another machine), delete the task from history and start a new one.

## Background service

On macOS and Linux, the CLI, VS Code extension, and desktop app share a local background service (started automatically by `texra chat`, `texra tasks`, VS Code, or the desktop app; it exits after 10 minutes idle). Tasks keep running if you close the terminal, and any open VS Code or desktop window for the same project handles window-only actions like diff previews and diagnostics.

If the service cannot start (or `TEXRA_NO_SERVICE=1` is set, or on Windows), `texra chat` runs locally in its own process. `texra run`, `-p`, and `--output-format ndjson` always run locally.

```bash
texra tasks list                                   # tasks across projects (* = running)
texra tasks start --instruction "<text>"           # start a task in the service
texra tasks start --agent antigravity --instruction "Check the references"
texra tasks attach <id>                            # follow live (Ctrl-C detaches)
texra tasks send <id> "<text>"                     # send a follow-up or resume
texra tasks stop <id>                              # stop a running task
```

You can shorten any `<id>` to a unique prefix. A connected client that starts or resumes a task controls its conversation and subtasks until it exits or the task ends. Other clients can watch. They cannot send messages, change models, answer approvals or stop that task. A one-shot command such as `texra tasks start` releases control when the command exits.

Multiple terminals can attach to the same task; `attach` is read-only, so answer pending approvals in `texra chat` via `/tasks`. Per-command approval settings (`--approval-policy`, `TEXRA_APPROVAL_POLICY`) apply only to that task and set `ask` or `yolo` for it. With `--no-input`, the task follows the same approval policy without prompting.

Manage the service directly:

```bash
texra service status    # pid, version, socket, clients, running tasks
texra service stop      # stop the service (running tasks can be resumed)
texra service restart   # reload shell PATH, keys, or config.json changes
texra serve             # run in the foreground
```

The service listens on a user-only socket in `~/.texra/run/` (logs in `~/.texra/run/serve.log`) and inherits `PATH` and keys from your login shell. When a newer TeXRA version starts, it signals any older running service to complete active tasks and exit before starting the updated service.

## Tools and integrations

In the interactive TUI, `/plugins` lists TeXRA's plugins, including the
external agent integrations shown in the extension settings, alongside
installed plugins and MCP servers, and toggles those that can be enabled or
disabled. User-installed plugins are also managed from the shell with
`texra plugin` (see above).

## Models and memories

List available models and manage which ones appear in the model pickers:

```bash
texra models list
texra models show deepseek/deepseek-v4-pro
texra models enabled
texra models enable xai/grok-4.7
texra models disable xai/grok-4.7
```

## Project defaults

Run `texra config` in a terminal, or `/config` in a chat, to open the
configuration view; `texra config show` prints the settings for scripts.

The CLI reads optional, non-secret defaults from `.texra/config.json` in the
current project, a file you write yourself or ask the assistant to write.
Command-line flags override environment variables, environment variables
override the project file, the project file overrides your user
configuration file (`~/.texra/v1/global-storage/config.json`), and that file
overrides built-in defaults.

<ConfigPrecedenceStack />

<p class="hero-caption">Precedence order, from highest to lowest: CLI flags override <code>TEXRA_*</code> environment variables, which override <code>.texra/config.json</code>, which overrides your user configuration file, which overrides the built-in default (<code>deepseek/deepseek-v4-pro</code>).</p>

```json
{
  "texra.model": "deepseek/deepseek-v4-pro",
  "texra.outputFormat": "text",
  "texra.chat": {
    "model": "deepseek/deepseek-v4-pro"
  },
  "texra.run": {
    "model": "deepseek/deepseek-v4-pro"
  }
}
```

Supported top-level keys are `texra.model` and `texra.outputFormat`;
`texra.chat` and `texra.run` may each set a command-specific `model`
default. Shared TeXRA settings supported by the CLI, such as
`texra.telemetry.enabled` (which a project file can only disable), are also
accepted. The built-in CLI model default is `deepseek/deepseek-v4-pro`.

The approval policy (`texra.approvalPolicy`) is not read from
`.texra/config.json`, because a cloned repository can include that file. Set
it with `/config` or the settings view: it is stored in your user storage for
the current project, and a value in your user configuration file serves as the
default for all projects. A project file that sets it is ignored and `texra doctor` reports the key.

The corresponding environment variables are `TEXRA_MODEL`,
`TEXRA_OUTPUT_FORMAT`, and `TEXRA_APPROVAL_POLICY`. An approval policy
specified for a command (`--approval-policy` or `TEXRA_APPROVAL_POLICY`)
applies only to that command's tasks and does not replace the stored setting.
`texra chat`, `texra resume` and `texra tasks start` take it; `texra run`
approves everything and ignores it.
Run `texra doctor` to see which project config file was loaded and whether any
keys were ignored.

Two additional environment variables control CLI behavior:

| Variable                              | Effect                                                                     |
| ------------------------------------- | -------------------------------------------------------------------------- |
| `TEXRA_NO_TELEMETRY` / `DO_NOT_TRACK` | Turn off usage logging ([Usage logging](./configuration.md#usage-logging)) |
| `TEXRA_NO_UPDATE_CHECK`               | Skip the daily check for a newer `texra` release (environment-only)        |

Usage logging can also be turned off with `"texra.telemetry.enabled": false`
in your user configuration file, `~/.texra/v1/global-storage/config.json`
(`texra doctor` prints this hint). The environment variables override a stored `true`, but
not the reverse: they can only switch logging off.

Setting either variable to `1`, `true`, or any value other than `0`, `false`,
`no`, `off`, or an empty string disables the feature; those values (or leaving
the variable unset) keep it enabled.
