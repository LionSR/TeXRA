<script setup>
import IntegrationCard from '../.vitepress/components/IntegrationCard.vue';
import DelegatedStreamHero from '../.vitepress/components/DelegatedStreamHero.vue';
</script>

# Agent integrations

You can run a TeXRA task with a coding agent you already use. Sign in
through that agent's CLI and enable its plugin. To let the agent manage
projects and delegate work, start a [Bot chat](#bot-with-a-coding-agent).
You can also have TeXRA's assistant delegate tasks such as numerical
checks or figure scripts to any of these agents.

- **OpenAI Codex**: a sandboxed coding agent on your ChatGPT Plus / Pro plan
  (or an OpenAI API key). The assistant invokes it through the `codex` tool.
  (ChatGPT Pro/Business plans also include monthly API credits for TeXRA's own
  OpenAI models; see [Getting API keys](./installation.md#setting-up-api-keys).)
- **Claude Code**: Anthropic's coding agent on your Claude Pro / Max plan
  (or an Anthropic API key). The assistant invokes it through the `claude_code`
  tool. (Claude Max/Team plans also include monthly API credits for TeXRA's own
  Anthropic models; see [Getting API keys](./installation.md#setting-up-api-keys).)

- **Google Antigravity**: Google's coding agent on your own Google sign-in in
  the Antigravity CLI (`agy`). The assistant invokes it through the
  `antigravity` tool.

Each integration is configured from its row under **Settings → Plugins**. When
the assistant invokes the tool, the delegated session streams live in a
separate tab in the Tasks view while TeXRA continues its own work.

When you start a task directly with a coding agent, it uses its own tools.
Starting or continuing that task does not load TeXRA's installed plugins
or start their MCP servers.

## Quick start

All three integrations use the same setup flow in TeXRA Settings.

1. Open **TeXRA: Open Settings** (`Ctrl+Shift+P`) → **Plugins** (<wa-icon library="texra" name="cube"></wa-icon>).
2. Switch on **OpenAI Codex CLI**, **Claude Code CLI** or **Google Antigravity CLI**. They are off by default. When it shows **Needs setup**, the setup actions expand automatically.
3. Select <wa-icon library="texra" name="terminal"></wa-icon> **Install in terminal**, then <wa-icon library="texra" name="right-to-bracket"></wa-icon> **Sign in** to OAuth in your browser.
4. Reopen Settings (or select **Re-check** on the **Plugins** page). The status changes to a green <wa-icon library="texra" name="check"></wa-icon> check (tooltip **Ready**) once TeXRA detects the install. The line under the row names the signed-in account.

<IntegrationCard />
<p class="hero-caption">Each integration has its own row: a <strong>Needs setup</strong> row expands to show setup actions, and <strong>Re-check</strong> updates the status to <strong>Ready</strong> with a settings summary.</p>

In the terminal client, `/plugins` lists the same integrations with their
state and switches each one on or off. Install and sign in to each CLI with its
own installer and sign-in command.

Per-call approval prompts follow **Settings → General → Approval**: **Auto-approve** (default) or **Ask**. Choose **Ask** to review each launch, or approve all agent work for the task on its first request card. When you approve a single launch, Codex runs in `workspace-write` mode and Claude Code in `acceptEdits`; under **Auto-approve** (or an all-agent-work grant), Codex runs with full permissions and Claude Code in its auto mode, which runs what it was asked to do and refuses actions that go beyond it. Auto mode needs a model that has it, such as the default; with an older model Claude Code refuses edits, and the run log says so. Codex does not pause for interactive approval prompts during a turn.

Both CLIs are installed once per machine and shared by VS Code, the desktop app, and the CLI. Neither CLI is bundled with TeXRA, so TeXRA uses whichever version is installed on your machine.

::: warning Windows
TeXRA spawns each CLI binary directly in the same environment as the extension host, so it requires a native `.exe` binary rather than the `claude`, `.cmd`, or `.ps1` shims created by a global npm install. Claude Code is therefore installed with `winget` (or its native installer) on Windows, which is what **Install in terminal** offers there. For Codex, **Install in terminal** on Windows runs OpenAI's PowerShell installer (`irm https://chatgpt.com/codex/install.ps1 | iex`), which installs a native `codex.exe` that TeXRA finds without a restart. TeXRA looks for each CLI in the environment it runs in, so an install inside WSL is found only when TeXRA itself runs inside WSL (the **WSL Remote** case below), not from a native Windows window.

- **WSL Remote**: open TeXRA inside the WSL window before installing.
- **Native Windows**: install the CLI on Windows so the native binary is on PATH.
:::

## OpenAI Codex

### Install and authenticate

- **Install** with `npm install -g @openai/codex`, or `brew install codex` (macOS), or the official installer linked from [developers.openai.com/codex/cli](https://developers.openai.com/codex/cli). **Install in terminal** picks Homebrew automatically when you have it, so the button works without a Node install; on Windows it runs OpenAI's PowerShell installer instead (see the Windows note above).
- **Sign in** with `codex login` to use ChatGPT Plus / Pro, or set `OPENAI_API_KEY` in the shell you launch VS Code from to bill against an API account.

### Settings

| Setting              | Options                                                      | Default       | What it controls                                                                                                                                                                       |
| -------------------- | ------------------------------------------------------------ | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Model**            | the current OpenAI models your ChatGPT plan can use in Codex | `GPT-6.2 Sol` | Which model Codex runs.                                                                                                                                                                |
| **Reasoning effort** | `Low`, `Medium`, `High`, `Extra high`, `Maximum`             | `Medium`      | Reasoning effort level for Codex. If the model or installed Codex version does not support the selected level, the nearest supported level is used; older installs support up to High. |

Providers, MCP servers, and custom instructions come from Codex's own `~/.codex/config.toml`.

### Follow-ups

Codex can take several turns to finish a goal in one call. The transcript
shows each turn. The calling agent receives the last turn's response and
the sum of the token counts Codex reported. If Codex reports a failure,
the error includes the thread ID when available. Completed turns still
count toward usage if a later turn fails.

If the connection to the CLI breaks, the error keeps the thread ID from
the last completed turn or the ID you asked to resume. A new thread can
appear in the transcript before Codex saves the prompt, so TeXRA leaves
that ID out of the error until a turn completes.

To continue the same session, the calling agent calls `codex` again with
the returned `thread_id`. While that call runs, TeXRA rejects other calls
that name the same thread in the same project session.

On resume, [Codex can include tokens from earlier calls](https://github.com/openai/codex/issues/49574)
in its first reported count. Adding the counts across calls can therefore
overstate the tokens used.

## Claude Code

### Install and authenticate

- **Install** with `npm install -g @anthropic-ai/claude-code`, or `brew install --cask claude-code` (macOS), `winget install Anthropic.ClaudeCode` (Windows), or the native installer at [claude.com/code](https://claude.com/code).
- **Sign in** with `claude login` to use Claude Pro / Max, or set `ANTHROPIC_API_KEY` (Settings → Models → API keys → Anthropic, or the environment), or run `claude setup-token` to set `CLAUDE_CODE_OAUTH_TOKEN`. With none of these set, the CLI falls back to any existing `claude login` session.

### Settings

| Setting              | Options                                          | Default      | What it controls                                                                                                               |
| -------------------- | ------------------------------------------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| **Model**            | the current Claude models                        | `Sonnet 5.6` | Which Claude model the delegated agent runs on. Agents may override per call.                                                  |
| **Reasoning effort** | `Low`, `Medium`, `High`, `Extra high`, `Maximum` | `Medium`     | Reasoning effort level for Claude Code. If the model does not support the selected level, the nearest supported level is used. |

MCP servers, custom instructions, and hooks come from Claude Code's own configuration.

If Claude Code reports a valid result and then exits with an error, TeXRA marks
the turn as failed and keeps its session ID and reported usage. On resume,
TeXRA subtracts the amount already counted from Claude Code's cumulative
estimate. If the estimate falls, TeXRA counts only new tokens until the
cost exceeds the previous total or the session resets.
If the CLI exits without a result, any text it streamed stays in the
transcript as partial work.

### Follow-ups

To continue an earlier Claude Code session, the calling agent calls
`claude_code` again with the `session_id` returned in the previous result. The
new prompt is appended to that session as the next turn. A session with a turn
still in progress rejects additional calls until that turn completes and
returns its result.

If Claude Code fails to start, for example because its configuration file
is invalid, fix the problem and send the instruction again. A task keeps
its previous session ID, and a delegated resume returns the ID it tried
to open. A failed first launch or fork has no new session ID to continue.
TeXRA does not resend the failed instruction automatically.

## Google Antigravity

TeXRA drives the Antigravity CLI through the Agent Client Protocol
(`agy acp`). Install the CLI from [antigravity.google](https://antigravity.google),
run `agy` once to sign in with your Google account, and switch on the
**Google Antigravity CLI** row under **Settings → Plugins**. The row names
the account the CLI reports. The sign-in stays in the CLI.

The assistant may name one of the CLI's own model ids (for example
`gemini-4-neon-high`); without one, the turn runs on the model the CLI is set
to. When you approve a single launch, Antigravity may edit files and is
refused anything else it asks permission for, such as a shell command; under
**Auto-approve** (or an all-agent-work grant) every request is granted.

To continue an earlier session, the calling agent calls `antigravity` again
with the `session_id` returned in the previous result.

## A coding agent as the task's own agent

A task can run on one of these agents directly, with no TeXRA model in
between, so it needs no API key of your own. Turn on its plugin under
**Settings → Plugins**. In the desktop app and the VS Code extension,
pick the agent from the agent menu under the new-task box
(it reads **TeXRA** until you change it). Open the model menu next to it
to choose a model and its reasoning effort. The launcher remembers a separate
choice for each agent. To change either setting for the next turn, open the
same menu below the conversation after the agent finishes replying.

Turning the plugin off removes the agent from the menu and hides its model
picker. The task keeps its model and any queued messages. Turn the plugin
back on to continue the conversation. For an unsent draft, you can also
choose **TeXRA** from the agent menu.

Antigravity lists the models available to your signed-in account. Choose
**CLI default** to use its current setting. In the terminal, include the
effort in the model name, as in these examples.

```bash
texra run --agent codex --model openai/gpt-6.2-sol@high --instruction "Check the derivation"
texra run --agent claude_code --model anthropic/claude-sonnet-5-6@medium --instruction "Tighten the abstract in main.tex"
texra run --agent antigravity --model gemini-4-neon-high --instruction "List the open TODOs in this project"
```

`--agent` selects the coding agent for `texra run`, `texra chat` or
`texra tasks start`. Its CLI handles authentication and billing. Omit
`--model` for the agent's default or choose a model supported by your
account. In `texra chat`, `/model` and `/effort` change the next turn
on the same thread. These choices leave your TeXRA model preferences
unchanged. `/status` identifies the CLI that manages model access.

## Bot with a coding agent

With the **Bot** plugin enabled (the default), open **Bot**
in the [desktop app](./desktop.md) and choose a coding agent for a new
task. From a terminal, enable the plugin for the CLI you already use and
start a Bot chat. Each row is an independent choice.

| Agent       | Enable once                             | Start a chat                           |
| ----------- | --------------------------------------- | -------------------------------------- |
| Codex       | `texra plugin enable texra:codex`       | `texra chat --bot --agent codex`       |
| Claude Code | `texra plugin enable texra:claude-code` | `texra chat --bot --agent claude_code` |
| Antigravity | `texra plugin enable texra:antigravity` | `texra chat --bot --agent antigravity` |

For example, ask “Which tasks are waiting for me? Open my other project
at `/work/atlas`, ask a worker to check the references, and summarize
its reply.” The terminal stays in its starting folder (`--cwd`). Opening
another project adds it to that chat until you close it or leave the chat.
Only the desktop can switch the displayed project. If a worker in another
project needs approval or asks a question, its card appears in your terminal
with the project path and task ID, even without the background service.

TeXRA gives the agent a temporary MCP connection for each turn. The
connection is local to this machine and requires no global MCP settings.
`texra plugin show texra:bot` shows the Bot plugin's native and MCP tools.
The MCP tools cover the following actions.

| Tool                | What the agent can do                                                                                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `session`           | Identify the project and task. List agents, models and tasks, read a reply, start a task or send a follow-up.        |
| `projects`          | List open and recent projects, open a folder by absolute path, show a project on desktop or close an idle project.   |
| `coordinate`        | List tasks in other open projects, get a reply, start a task or send a follow-up.                                    |
| `executions`        | List runs, check status, wait up to 45 seconds or read conversation pages, a report or metadata about changed files. |
| `resources`         | Inspect available models, remaining quotas reported by plans and CLI accounts, and recorded spending.                |
| `ask_user_question` | Ask a question in TeXRA under the **Ask** approval policy (`--approval-policy ask` in the terminal).                 |
| `program`           | List enabled built-in programs and propose running one on project files.                                             |

You review each project change, task launch and message, including the
destination and instructions, even under **Auto-approve**. The receiving project applies its own
permissions. A new task inherits the caller's agent and model unless you
choose another. A native TeXRA agent or program needs its own model access.
Programs can edit files and run commands. Turning off the **Multi-Agent Workflow**
plugin blocks delegation, including programs.

Keep the Bot chat and target project open to receive the worker's
reply automatically. You can also ask for its status or latest reply later.
Ordinary chats, headless runs and workers launched by Bot receive
no management connection. TeXRA exposes no shell, direct file access, SQL
or stop command through this connection. The coding agent retains its
own tools and permissions.

To turn off the integration, disable **Bot** in Plugins or run
`texra plugin disable texra:bot`. Re-enable it with
`texra plugin enable texra:bot` and start a new turn.

## Running an integration

Turn the integration on under **Settings → Plugins**, then ask the assistant:

> Use codex to sketch a minimal FastAPI server that returns a JSON healthcheck.

> Use claude_code to add a `--dry-run` flag to the build script and update its tests.

When the assistant invokes the tool:

1. A new stream tab opens on the Tasks view labelled `codex` or `claude_code`.
2. You see the delegated agent's reasoning, the commands it runs, the file changes it makes, and any web searches (<wa-icon library="texra" name="globe"></wa-icon>), all live.
3. When the call succeeds, the run displays **Completed**. Select <wa-icon library="texra" name="circle-stop"></wa-icon> **Stop** to end a call early.
4. The calling agent receives the result and can send a follow-up using the returned `thread_id` or `session_id`.

Both tools deliver their result as a follow-up message, so they are not available in a one-shot run such as `texra run`; there the assistant delegates to a helper agent instead.

<DelegatedStreamHero />
<p class="hero-caption">The delegated session streams live in its own Tasks view tab (reasoning, commands, file changes, and web searches), then shows <strong>Completed</strong> and returns its result to the calling agent.</p>

## MCP servers

TeXRA supports local stdio [Model Context Protocol](https://modelcontextprotocol.io) servers:

- **Plugin-bundled MCP servers** (recommended): any MCP servers included in an [installed plugin](./texra-cli.md#plugins) are automatically available to the assistant while that plugin is enabled.
- **Manual `~/.texra/mcp.json`**: open via **Settings → Plugins → Open mcp.json** (same format as Claude Code's `.mcp.json`). Note: servers listed _only_ in `~/.texra/mcp.json` are currently available only to custom runs/scripts that explicitly request `mcp__<server>__<tool>` (or `mcp__<server>__*`) — the default assistant does not automatically load them yet.

```json
{
  "mcpServers": {
    "notion": {
      "command": "npx",
      "args": ["-y", "@notionhq/notion-mcp-server"],
      "env": { "NOTION_TOKEN": "ntn_..." }
    }
  }
}
```

Server names may use letters, digits, `_`, and `-` (up to 32 characters, no `__`, not ending in `_`). Servers must support MCP revision `2025-11-25` (TypeScript SDK 1.25+); incompatible or failing servers are skipped with an explanation in the transcript.

- **Approval:** Every MCP tool call uses the same approval rules as shell commands (**Settings → General → Approval**). `texra run` approves every MCP tool call.
- **Lifecycle:** A server starts on first use, is shared by tasks in the project, and stops 30 minutes after the last task finishes.
- **Environment:** Inherited environment variables containing `KEY`, `TOKEN`, `SECRET`, `PASSWORD`, or `CREDENTIAL` are stripped so provider keys are not exposed to MCP servers; pass required credentials explicitly in `env`.
- **Limits:** Calls time out after 60 seconds, and output over 200,000 characters is truncated in the middle.

Project-level `.texra/mcp.json` files, HTTP servers, servers that change their
tool list while running, and MCP resources and prompts are not yet supported.

## Troubleshooting

The exact error message is shown inline on the row, below its description. Read it before applying a fix.

### OpenAI Codex

| Message                                        | Fix                                                                                                                                     |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `@openai/codex-sdk package not found`          | Reinstall TeXRA (in a source checkout, run `corepack pnpm install`), then **Re-check**.                                                 |
| `Codex SDK loaded but native binary not found` | Run the install command the message names in the same environment as the extension host. On Windows, follow the **Windows** note above. |

**`codex login` opens a terminal but nothing happens.** The button runs `codex login` in a fresh integrated terminal. Focus the terminal and press **Enter** if the browser didn't open, or paste the login URL manually.

**Turn interrupted by a window reload.** TeXRA interrupts Codex turns when the extension reloads and marks the run as Interrupted. Start a new turn with the previous `thread_id` to resume the session.

### Claude Code

| Message                                                         | Fix                                                                                                                                     |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `@anthropic-ai/claude-agent-sdk package not found`              | Reinstall TeXRA (in a source checkout, run `corepack pnpm install`), then **Re-check**.                                                 |
| ``Claude Code SDK loaded but native `claude` binary not found`` | Run the install command the message names in the same environment as the extension host. On Windows, follow the **Windows** note above. |

**`claude login` opens a terminal but nothing happens.** The button runs `claude login` in a fresh integrated terminal. Focus the terminal and press **Enter** if the browser didn't open, or paste the login URL manually.

### Either integration

**Status remains "Needs setup" after installation.** Reload the window (`Developer: Reload Window`) so the extension re-checks for the binary.

## Next steps

- [Configuration](./configuration.md): full Settings reference
- [LaTeX tools](./latex-tools.md): other local tools TeXRA integrates with
- [Research tools](./research-tools.md): Zotero and web search
