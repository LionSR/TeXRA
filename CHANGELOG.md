# Changelog

Changes in TeXRA 1.0 and later. Earlier versions are in the
[0.x changelog](https://texra.ai/changelog-0.x).

## Unreleased

TeXRA 1.0 puts the AI subscriptions you already have on one hard problem.

- **Your subscriptions work together.** One task can use your ChatGPT plan, your
  Grok plan and your API keys, with a different one for each agent.
- **Tasks keep running** after you close the window, and continue after a crash.
- **Codex, Claude Code and Antigravity** can take a task, with their own
  sign-in.
- **There is no TeXRA account.**

Before you upgrade: 1.0 starts with an empty task list, and you enter your keys
again. Your files and your 0.40 data are not changed. Everything below is
relative to 0.40.10.

### Breaking Changes

- **A subscription switch is your setting, not the project's.** A project's
  `config.json` can no longer turn "ChatGPT subscription" or "Grok
  subscription" on or off.
- **A self-hosted Overleaf address on `http` is refused** unless the server is
  on this machine, so your Git token is never sent unencrypted.

- **TeX is no longer looked for in retired install folders.** `MiKTeX 2.9`
  folders and macOS's `/usr/texbin` are not searched; add such a folder to
  `PATH` if you still use one. Audio files are transcribed with OpenAI's
  `gpt-transcribe` in place of `gpt-4o-transcribe`.

- **`--no-input` is gone.** It did exactly what `--print` does; use
  `--print`. `CI=1` and piped input still turn prompts off on their own.

- **Auto-approved Claude Code agents run in Claude Code's auto mode.**
  Under **Auto-approve** or an all-agent-work grant, a `claude_code` agent
  no longer skips every permission check: Claude Code's classifier runs what
  the agent was asked to do and refuses actions beyond it, and the agent
  reports what was refused. A model without auto mode, such as Claude Haiku
  4.5, starts in Claude Code's default mode, which refuses edits; the run log
  warns when that happens. Codex is unchanged.

- **The `agent` tool is now `subagent`.** A script calls
  `await subagent("...", { system: "..." })`, and a plugin agent or program
  that lists its tools names `subagent`. The name `agent` is no longer a
  tool; `task`, which starts an independent task, is unchanged.

- **`texra run chat` is now `texra run`.** `texra run --instruction "..."`
  has the assistant answer once and exit; `texra run <program> --input ...`
  still runs a program. The word `chat` is no longer a target, and typing it
  is answered with the list of programs.

- **Create Sample Project is gone.** The command, the bundled
  `texra-sample` draft, the welcome view's **Start from a sample** row and
  the **Create sample project** button of an empty project are removed.
  Open the folder of a paper you have, or bring one in with **Import
  Overleaf** or **Import arXiv**.

- **LaTeX formatting is gone.** **Format Current LaTeX File**, the
  formatting step after **Download arXiv Source**, the **Formatting**
  section of **Settings → LaTeX** and the settings `latex.formatter`,
  `latex.latexindentConfig` and `latex.texfmtConfig` are removed, and
  `latexindent` and Perl no longer appear as missing dependencies on first
  use or in `texra doctor`. Format a file with your editor (LaTeX Workshop
  runs `latexindent`), or ask the assistant to run `latexindent` or
  `tex-fmt` in the shell. **Show criticism as editor diagnostics** moved
  to **Settings → LaTeX → VS Code settings**.

- **The setup script function `invoke_command` is gone.** In VS Code the
  assistant no longer opens a TeXRA command or a Lean 4 installer for you.
  The same commands are in the Command Palette, and the settings pages and
  the welcome page open the same flows.

- **The setup script function `send_to_terminal` is gone.** In VS Code the
  assistant no longer types a command into an integrated terminal. A
  command that needs your password or an answer at a prompt (`sudo`, an
  installer that asks to confirm) is one you run in your own terminal, as
  in the desktop app and the terminal client; the assistant can check the
  result afterwards.

- **The setup script function `unset_api_key` is gone.** Remove a key
  under **Settings → Models** or with **Remove API Key**, which already
  did it.

- **The Getting Started walkthrough is gone.** The VS Code walkthrough,
  **Open Getting Started Walkthrough** and the welcome page's **Open
  walkthrough** button are removed. The welcome page and **Run Setup
  Assistant** are the one way in.

- **`texra init` is gone.** `.texra/config.json` is a file you write
  yourself or ask the assistant to write; the
  [CLI guide](https://texra.ai/guide/texra-cli) lists its keys. `texra
  config` and `/config` change the settings the configuration view shows.

- **`texra install-github-action` is gone.** Add the code-review workflow
  from the [code review guide](https://texra.ai/guide/code-review), which now shows
  the file, or ask the assistant in that repository to add it and open the
  pull request. SDK: `@texra-ai/worldline/node` no longer exports
  `currentBranch`, `isGitRepository`, `localBranchExists`,
  `originDefaultBranch`, `originUrl` and `repositoryRoot`.

- **The setup script function `install_vscode_extension` is gone.**
  Install LaTeX Workshop or the Lean 4 extension from **Settings → LaTeX**
  or the plugin's card under **Settings → Plugins**, which already offered
  it.

- **Compile TikZ Figures from Current File is gone.** The VS Code command
  and the `texra.latex.tikzTemplate` setting are removed: ask the assistant
  to render a figure, which compiles it in its shell and reads the PDF.

- **Fix LaTeX Compilation Errors is gone.** The VS Code command and its
  editor-title button are removed: ask the assistant to fix the file, which
  compiles and checks its own edits. SDK: `helperModel` is gone from
  `StartOptionsSchema`; a start runs on the model its config names.

- **Delete All build/ Folders in Project is gone.** The VS Code command is
  removed. Delete a `build/` folder in the file explorer, ask the assistant
  to, or use LaTeX Workshop's **Clean up auxiliary files**.

- **Count Words in Current LaTeX File is gone.** The VS Code command and
  the TeXcount row under Settings → LaTeX → Dependencies are removed, and
  setup no longer asks you to install `texcount`. Ask the assistant for a
  word count (it runs `texcount` in its shell when it is installed), or use
  LaTeX Workshop's own word count.

- **The bundled `arxiv` and `github` skills are gone.** The assistant still
  finds papers on the web and in your Zotero library, and can still run
  `gh` in its shell when you ask; it just no longer carries step-by-step
  instructions for either. The **Download arXiv Source** command is
  unchanged.

- **An approval prompt left open when TeXRA quits is not kept.** A command,
  edit, question or plan waiting for your answer is held only while TeXRA
  runs it, as in Codex and opencode. After a restart the assistant is told
  the call did not finish, and asks again if it still needs it; an answer
  given from a window that still shows the old prompt is refused. An
  "approve all in this task" choice is still kept.

- **After a crash or a restart, work that was cut short is not run again by
  itself.** When you resume a conversation, a tool call, script or helper
  agent that was running when TeXRA stopped is shown as interrupted, with an
  outcome nobody knows, as Codex and opencode show it; the assistant then
  decides what to run again, and a script it runs again reuses the helper
  agents that had finished. Scripts no longer forbid `Date.now()` and
  `Math.random()`. A stopped background script no longer offers **Resume**;
  ask the assistant to run it again. Opening a project no longer starts a
  conversation whose wake-up time passed while TeXRA was closed: the note is
  read when you next continue that conversation. Helper agents and one-shot
  runs can no longer set a wake-up. Plugin hooks may run again after a
  restart.

- **A model request that keeps failing ends the turn, with no Retry card.**
  TeXRA still retries a failing request by itself, waiting longer each time;
  once those retries are used up, the turn ends and the error is shown, as
  in Codex. To try again, send a message or resume the conversation. The
  card that asked whether to retry, and its **Retry with your own API key**
  button, are gone: to move a run onto your key, turn the subscription off
  in Settings. Failed attempts are no longer saved with the conversation,
  so a conversation that hit a network error resumes like any other.

- **`--no-input` no longer blocks commands and edits.** It still makes a
  command run without prompting, as `--print` does, but it used to block
  commands and edits as well.

- **`texra run` approves everything and never prompts.** Every command,
  edit, tool call, plan and helper agent a headless run needs is approved,
  as under Auto-approve, even when your approval policy is Ask: it no
  longer asks on the terminal or blocks them. `texra run` no longer takes
  `--approval-policy` and ignores `TEXRA_APPROVAL_POLICY`, which still set
  the policy for `texra chat`, `texra resume` and `texra tasks start`. A
  question the assistant asks is declined, and trusting a plugin's native
  code is refused.

- **Agents no longer ask before running commands or editing files.** The
  approval policy now defaults to Auto-approve. Set it to **Ask** in
  Settings → General → Approval (or `/approval` in the terminal) to review
  each command and edit as before. A policy you already chose is kept, except
  Block, which is gone: a saved Block policy is read as Ask, with a warning.

- **A lost ChatGPT or Grok sign-in no longer bills your API key.** With
  the subscription switched on, a session that was missing or unreadable
  turned the subscription off without a word, and OpenAI or xAI models ran
  on your API key. They now stop with "Not signed in with ChatGPT. Run
  sign-in first." Sign in again, or turn the subscription off to use your
  key. Models the subscription does not serve are unaffected.

- **A conversation no longer exports as PDF.** **Export conversation…**
  offers HTML (a shareable webpage) and Markdown; the LaTeX/PDF format and
  its compile step are gone.

- **Memory is two folders of Markdown files, with no memory tool.** An
  agent reads and writes its notes with its ordinary file tools, and is
  shown each folder's index, `MEMORY.md`, at every request, so nothing has
  to be loaded by hand at the start of a conversation. There is a folder
  for you in every project (`~/.texra/memories/`) beside the project's own.
  Pinning is gone: what an agent should always see goes in `MEMORY.md`.
  The Memory tab is the switch and two **Open folder** buttons; its list,
  the `texra memory` commands and the chat's `/memory` are removed, and so
  is the `memories` option of the `subagent` and `program` tools. Notes
  already saved stay where they are, with no `MEMORY.md` until an agent or
  you write one. A custom agent that lists the `memory` tool needs that
  line removed.

- **TeXRA 1.0 starts fresh.** Conversations, saved runs, settings kept by the
  app, remembered desktop projects and the CLI's input history from 0.40 are
  not imported; they stay on disk, unread. Project documents, research files
  and `.texra/config.json` are untouched. From 1.0 on an update keeps your
  history. A project a newer TeXRA has saved into opens only in that
  version: an older one stops with a message naming the history file instead
  of changing it.
- **Enter your API keys and sign in again.** Every TeXRA app, the background
  service included, now reads one credential folder, `~/.texra/secrets/`
  (one file per key, readable by your user alone, not keychain-encrypted), so
  a key saved in one app works in all of them. Keys kept in VS Code's secret
  storage, the system keychain or the terminal's `~/.texra/secrets.json` are
  not carried over: add them again from Settings › Models, **TeXRA: Set API
  Key** or `texra auth`, and sign in to ChatGPT or Grok again. ChatGPT
  sign-in is browser-only.
- **The TeXRA account is gone.** `texra login`, `texra logout`, the VS Code
  and desktop sign-in, the Account tab and hosted agents are removed.
  Everything ships with the app and works offline, and model calls run on
  your own key or subscription. The hosted agents `elevate`, `humanize`
  and `verifyFix` are not bundled.
- **OpenRouter and GitHub Copilot are no longer supported.** The OpenRouter
  switch and key, the "Copilot in VS Code" subscription route and the
  Copilot Chat tools (`#texra_arxiv_search`, `#texra_web_fetch`,
  `#texra_crossref_search`) are removed. Models only those routes served are
  no longer offered, and a model that used one now takes its own provider's
  key or subscription.
- **Models are named `provider/id[@effort]`.** Settings, `--model` and
  `TEXRA_MODEL` take names such as
  `anthropic/claude-opus-5-5@high`; `@none` turns thinking off where the
  model allows it. The old short names (`opus55`, `sonnet46T`, `gpt56`) are
  no longer read. Thinking and non-thinking versions of a model are one
  entry, and reasoning effort defaults to medium for every model.
- **A custom provider endpoint is saved per API format; enter it again.** A
  custom base URL is stored for the API it serves (OpenAI Responses,
  Anthropic Messages or Gemini Interactions), and the field says which. A
  URL saved by 0.40 is not read.
- **Requests to Anthropic changed.** They no longer send a temperature, and
  the API key
  goes out as `Authorization: Bearer` instead of `X-Api-Key`: update a
  gateway or proxy that reads only `X-Api-Key`.
- **OpenAI requests always use the Responses API.** The "Use the Responses
  API" setting and the Chat Completions fallback are removed, as are the
  per-provider Streaming switches (the global **Enable streaming** governs
  every provider), "Prefer short model names", and the settings
  `model.useBackgroundResponses`, `model.openaiParallelToolCalls` and
  `model.gpt5ReasoningSummary`. DeepSeek, Kimi, GLM, DashScope, MiniMax and
  xAI keys use each vendor's newer API; a model the vendor does not offer
  there is no longer available.
- **The document pipeline is gone: the assistant edits your files.** The
  agents `correct`, `polish`, `generic`, `devise`, `criticize`, `firstread`,
  `logic`, `notation`, `enhance`, `apply`, `merge`, `ocr`,
  `transcribe_audio`, `paper2slide`, `paper2poster` and `critic` have no
  fixed procedure behind them any more. Ask the assistant to proofread,
  polish, apply a review's comments or build a slide deck: it edits the
  files in place with its file tools, compiles them and runs `latexdiff`
  itself, and each edit asks under your approval policy. Nothing is staged
  in run storage, so there is no **Accept**, no revisions list, no
  **Archive outputs to History** or **Delete output files**, no latexdiff
  sheet, and no completion chime in VS Code. Two programs remain, because
  each is more than a prompt: `annotate` adds `\criticize` comments and
  checks in code that it changed nothing else, and `transcribe` turns
  images or audio into a new LaTeX file. `texra run <program>` prints the
  run's reply; `--output`, `--output-dir`, `--reflect`, `--attachTeXCount`,
  `--autoExtractFigure`, `--autoExtractTikzFigure` and
  `--autoCompileInputPdf` are removed, and JSON output has no
  `output.documents`, `runDirectory` or `copiedOutput`. The settings
  `documents.compileAfterOutput`, `documents.compileTimeoutMs`,
  `documents.openPdf`, `documents.rejectOnCompileFailure`,
  `latexdiff.generateBetweenRoundDiffs`, `agentOutputs.autoOpenFinal` and
  `git.numberOfCommitsToShow` are no longer read. The bundled Beamer slide
  and poster templates are no longer shipped.
- **One assistant instead of an agent menu.** Every task starts the same
  way: say what you want in the launch form, `texra chat` or bare `texra`;
  there is no agent to pick. The assistant does the work itself, hands parts
  to helper agents it sets up for each part, or starts a program. The jobs
  of the bundled agents are programs you start by name
  (`texra run <program> --input <file>`) or ask the assistant for: `review`, `search`,
  `derive` (was `research`), `solve` (was `prover`), `experiment` (was
  `numerics`), `code` (was `coder` and `engineer`), `review-code` (was
  `codeReviewer`), `simplify` (was `simplifier` and `codeSimplifier`),
  `test` (was `testEngineer`), `fix-latex` (was `latexFixer`) and
  `latexdiff` (was `latexDiff`). Slides and posters are requests in plain
  words, and the Lean agents' jobs are the Lean plugin's `prove`,
  `lean-simplify`, `lean-search` and `blueprint`. `orchestrator`, `assistant`, `progressCheck` and
  `creator` have no replacement of their own: the assistant plans,
  delegates and checks. Setup and the fix after a
  failed compile are the assistant, started with a first message written
  for that job.
- **Custom agents and TeXRA's bundled skills are removed.** Agent YAML files
  and the custom agents folder are no longer read, and the Agents library in
  Settings, customizing a built-in agent, `texra agents`, `--agent`,
  `/agent`, `texra config agents`, the default-agent settings
  (`texra.agent`, `texra.chat.agent`, `TEXRA_AGENT`), the agent step of
  `texra init` and the **TeXRA: Show Agents** command are gone. Put a
  project's standing rules in `AGENTS.md`; add skills from installed plugins
  or your skill folders (the Skills settings stay); package a repeatable
  procedure as a plugin program.
- **`subagent` and `script` replace the delegation tools.** `delegate_agent`,
  `delegate_workflow` and `delegate_multi_agents` are gone: `subagent` runs a
  helper agent, and a multi-agent workflow is a `script` whose
  `await subagent(...)` calls fan out and join in plain JavaScript. There are
  no saved workflow script files. A helper agent gets the tools it is given,
  whatever its parent was offered.
- **Removed tools.** `todo_write` (and the Todos panel), `crossref_search`,
  `arxiv_metadata`,
  `texcount` and `wolfram` (agents run `texcount` and `wolframscript`
  through the shell), the external `inquiry` tool with its plugin and
  threads, and the LaTeX Extraction plugin's `extract_figures`,
  `extract_tikz_figures` and `extract_bib_entries` (agents use `grep`,
  `read_file` and `bash`). The arXiv tools (`arxiv_search`,
  `download_arxiv_source`) and the Zotero plugin (`zotero_search`,
  `zotero_add`, `zotero_export`, `zotero_collections`, with the
  `texra.bib.zoteroPort` setting) are removed too: the bundled `arxiv` and
  `zotero` skills tell the assistant how to reach arXiv's API and Zotero's
  local server (port 23119) with `curl`, while **Enable skills for agents**
  is on. Lean:
  `lean_project`'s `fetch_file_cache` is `fetch_cache`, and `lean_file`
  takes only the file.
- **The GitHub activity plugin is removed.** The `github_subscription`
  tool, its row on the Plugins page and the GitHub token (Settings ›
  General › Git, `/config`) are gone; a token TeXRA stored is no longer
  read. The assistant runs `gh` through the shell instead and follows a
  pull request by scheduling itself a later turn; `gh` uses its own sign-in
  (`gh auth login` or `GH_TOKEN`). The bundled `github` skill holds the
  commands, while **Enable skills for agents** is on.
- **Agent teams and multi-agent presets are removed.** `texra multi-agent`,
  the built-in teams, saved custom teams and the desktop's team dialog are
  gone. Ask the assistant instead: it splits a large job across helper
  agents and programs.
- **One approval setting.** A run's approval policy (Ask or
  Auto-approve) decides whether shell commands, file edits, delegations and
  coding-agent launches ask first; under Ask each asks unless you granted it
  for the task on a request card. `requireEditApproval`,
  `requireBashApproval`, `codexSandboxMode`, `codexApprovalPolicy` and
  `claudeAgentPermissionMode` are gone: Codex and Claude Code children take
  their sandbox from the run that launches them. The policy is read only
  from your own settings: a `.texra/config.json` that sets it is ignored
  with a warning, so a cloned repository cannot loosen your approvals, and
  `texra init` no longer writes one. Approving an MCP tool, `codex` or
  `claude_code` call no longer grants later shell commands, and the setup
  assistant's configuration tools now ask.
- **`texra history list --output-format json` drops `inputBasename` and
  `description`.** Read `title`, which every surface shows. `texra plugin list`
  leaves out what a plugin does not have.

- **Goal mode is gone.** So are the `plan` tool, its approval card, the
  terminal's `/plan` and `/goal`, and the `texra.goal.*` settings. Say in your
  message when the work is done and who should check it. The assistant writes a
  script for the rounds and the check. A task started in an
  earlier preview can be read but not continued.
- **Project instructions come from `AGENTS.md`.** `.texrarules` is no longer
  read; rename it. With no `AGENTS.md` in the workspace,
  `~/.texra/AGENTS.md` is used.
- **Imported skills are off until you enable them.** The `.agents`,
  `.claude`, `.codex` and `.gemini` skill folders are always discovered and
  listed as "Imported"; the group is off by default, and the CLI's
  `--include-interop` flag is gone.
- **Settings that moved or went.** The helper model is stored as
  `texra.helperModel`; pick it again. The compile-after-output settings are
  `texra.documents.compileAfterOutput`, `.compileTimeoutMs`, `.openPdf` and
  `.rejectOnCompileFailure`. The ChatGPT-subscription input budget setting
  is gone: each model uses the input window the plan gives it.
  `latex.wrapCritiqueInAlign`, `latexdiff.tempFileLocation` and the
  "Automatically review your changes after each commit" setting are
  removed. `texra.logger.debugMode` governs transcript detail only; the CLI
  has `--verbose` and `--quiet`. LaTeX replacement rules now apply the
  longest match first, so replaced text can differ.
- **TeXRA no longer uses Pandoc.** The reasoning scratchpad is rendered by
  TeXRA's own Markdown conversion.
- **VS Code: Lean tools need `lake` on `PATH`.** They no longer go through
  the Lean 4 extension and no longer open the file or move the cursor.
- **VS Code: commands removed.** The Create agent with AI wizard, the Agent
  Review panel in Source Control (run the `review-code` program), Clean All
  LLM Output Files, Extract TikZ Figures from
  Current File, Indent All LaTeX Files, Import or
  Create LaTeX Project and `texra.showMultiAgent`. **New Task** replaces
  Show Launcher and New Session.
- **Desktop: the Settings › Shortcuts page is removed.** The fixed shortcuts
  are shown in the command palette.
- **Pack archives only the run's folder.** It no longer copies the input
  document's workspace PDF or deletes its LaTeX build files.
- **CLI: commands and flags.** Bare `texra` opens a chat, and
  `texra orchestrate` is gone. `texra run` takes a program, or `chat` for
  one answer from the assistant.
  `texra tools` is removed: switch plugins in `/plugins` and manage
  installed ones with `texra plugin`. `texra help <command>` is
  `texra <command> --help`; `-V` and the `--no-` form of flags that are off
  by default are gone; a single-value flag given twice is a usage error; a
  command group named alone prints its help and exits 0. `texra chat` no
  longer starts on the last run's model. `texra history show --export html`
  takes no `--assets-dir`. In the chat, `/api`, `/auth` and `/logout` fold
  into `/login`, `/yolo` into `/approval`, and `/tools` into `/plugins`. Esc no longer stops the running agent;
  use Ctrl-C.
- **CLI: machine-readable output changed.** `texra run --output-format json`
  carries the run's output under `output`, `runId` in place of `executionId`
  and `streamId`, and `usage.cost` in place of `totalCostUsd`. In NDJSON, a
  `usage` record reports one model call, a run's bounds are `run.activate`
  and `run.end`, and a tool call's `tool.start` is written when the call
  starts. `texra history` reports a run's `outcome` and whether it `continues`;
  `hasFlowRecord` is gone, and `history show --json` always carries
  `conversation`. `texra tools list` is gone and `texra skills list` JSON
  renames `sourceLabel` to `label` and `source` to `sourcePath`. The chat's
  exit line spells out its token counts.
- **The CLI needs Node.js 22.22.2 or later in 22.x, or 24.15 or later.**
- **MCP servers must speak MCP 2025-11-25.** A server that only speaks an
  older protocol revision (one built on the TypeScript MCP SDK before 1.25,
  December 2025, such as `@modelcontextprotocol/server-github`) no longer
  starts. Its tools are not offered; the rest of the run goes on, and the
  run's transcript and the log say `MCP server "<name>" did not start: it
  answered MCP revision 2025-06-18, but MCP 2025-11-25 is required; update
  the server (its MCP SDK is older)`. Update the server to a current release.
  A server that answers a newer revision is refused the same way, with
  the message saying this client does not accept it yet. SDK: the
  `framing` option is gone from `JsonRpcConnectionOptions` and
  `JsonRpcProcessOptions` (`@texra-ai/worldline/plugins`); a JSON-RPC
  connection speaks only LSP `Content-Length` framing.
- **Install your plugins again once.** An installed plugin's record now says
  whether it came from a folder or a Git repository. Records and copies from
  earlier builds stay on disk, untouched.
- **`texra run` NDJSON contract 5**: each plugin entry has `name`, `origin` and
  `path`.

### Features

- **Answers you can work with.** The assistant can put a live web page in its
  answer when seeing or changing something explains it better than text: a
  curve that follows a slider, a surface you turn, a data set you filter. It
  can keep a page as a file in your project, looks at what it drew and corrects
  it before it answers, and a page can put your choice in the message box for
  you to send. It knows what you did there: after you use a page, your next
  message ends with the page's name and where you left it, and the assistant
  can look at your copy on the screen. Pages run apart from TeXRA: they can
  read the project's files, and load nothing from the web. An exported
  conversation keeps the pages written in the answer itself.

- **Longer turns and a steadier assistant, on every model.** A turn with tools
  may now write up to 128,000 tokens where the model allows it (it was half
  the model's limit, so 64,000 on Claude and GPT), so thinking at high effort
  no longer cuts a long turn short. The assistant's instructions now ask it to
  keep to what you asked and list other work at the end, check each result
  once unless a mistake would be costly, search narrowly, say what it plans
  before long work, and weigh what other agents report by its evidence.

- **Talk to Bot in Slack.** Connect your workspace in TeXRA
  Desktop under **Settings → Slack**. Message **@texra** or mention it
  in a channel. A direct message continues your main conversation in
  TeXRA. Open **Bot** above Projects to return to it. Find
  earlier tasks and channel threads in Bot history or Search.
  Bot remembers your model choice, can look up past decisions and
  link to the original Slack discussion. It can also search Slack,
  read a thread or draft a message for you to review
  and send as yourself. Click the Slack label in TeXRA to open the
  original message.

- **The assistant comes back on its own, with no window open.** When a
  result will exist only later (a job running elsewhere, a reply you are
  waiting for, a deadline you named), the assistant now arranges to be
  continued at that time and says when, instead of waiting to be asked
  again. On macOS and Linux, a conversation that asked to be continued
  later (the `wake` tool) keeps its project open in the background service
  until the note is due, so the turn runs at its time after you close the
  window or leave the terminal. A
  wake-up that comes due while the service is not running, or on Windows
  with no window open, is still read late, when you next continue the
  conversation.

- **`texra tasks list` says when a task will continue by itself.** A task
  that holds a note for a later time ends its row with
  `note due <date and time>`, in projects that are not open too; `/tasks`
  shows the same beside the status, and the JSON rows gain `noteDue`
  (epoch milliseconds).

- **The assistant keeps its notes current.** It is now told to write down
  what a later conversation would otherwise have to find out again (a
  decision and its reason, a convention, where something is kept, what was
  tried and failed) and to correct a note it finds to be wrong, where it
  used to be told only that the notes exist.

- **Agents have names, and you can follow what they tell each other.** An
  agent the assistant starts goes by the label it was given, numbered when two
  would share one ("reviewer 2"), or by a star's name such as Vega when it was
  given none. Activity, the agent list, a script's card and the conversation's
  header show the name beside what the agent was asked. A queued message says
  who sent it, and a message between two agents appears in both conversations
  as "Vega → reviewer", with a link to the other one. The assistant can also
  look up which messages were sent and whether they were read.

- **You can edit or cancel a queued message.** In the desktop app and VS Code,
  every message you queued has Edit, which returns it to the input with its
  images, and Cancel; a wake-up the assistant arranged can be cancelled there
  too. In the terminal, `↑` in an empty input brings the newest one back to
  edit, and `Ctrl-C` returns all of them when it stops the response. A wake-up
  is listed there without a control: ask the assistant to cancel it. The queue
  reads as the conversation will, opens a long message in place, and says when
  one is not read at the next step: when the turn ends, when a wake-up is due,
  or once you continue a stopped task.
- **The assistant lists and cancels its own wake-ups without asking.**
  Only arranging a wake-up asks for approval, because only that starts a
  turn later. Listing the pending ones and cancelling one that is no
  longer needed used to ask too, which left a turn nobody was watching
  blocked on a question.

- **A wake-up arranged before a restart still happens.** Opening a project
  (in the background service, or in a window that runs its own tasks)
  continues each conversation that is waiting for a note it wrote for a
  time still ahead, so the turn runs when the note is due. It used to wait
  until you sent that conversation a message. Opening starts no turn: a
  note already overdue, and a turn that was interrupted, still wait for
  you.

- **Other agents and Bot see when a task will continue by
  itself.** `executions` marks a run holding a note for a later time with
  `wakes=<time>` and no longer counts the note as unread input, and
  `coordinate` and `project_executions` report it as `noteDue`, so an agent
  about to message or wait for a task knows it will come back.

- **A conversation says when it will continue by itself.** A conversation
  holding a note it wrote for a later time shows `note due <date and time>`
  on its tab in the desktop app and VS Code and in the terminal's status
  bar, where it used to read as one more queued message.

- **Codex, Claude Code and Antigravity show the signed-in account.** Under
  **Settings → Plugins** and **Settings → Models**, an installed CLI's
  line is the account it is signed in as, and the plan when it reports
  one. The sign-in stays with the CLI.

- **Lean 4 and Wolfram Language can be turned off.** Each switch under
  **Settings → Plugins** starts on. Off, agents are not offered that
  plugin: Lean's tools, programs and language servers stop, and the
  assistant is no longer told to run Wolfram through `wolframscript`.

- **Desktop Activity shows the plan, subagents and scripts together.**
  Open **Activity** in the top right of a conversation to see the plan,
  follow work started by a script and inspect each result. In VS Code,
  the plan stays in the conversation.

- **A task can run on Claude Code, Codex or Antigravity directly, with no
  API key.** `texra run --agent claude_code --instruction "..."` (or
  `codex`, `antigravity`) hands the task to that installed agent on your own
  sign-in in its CLI, with its own prompt and tools. A message sent to the
  task afterwards continues the agent's own session. The agent's plugin must
  be on under **Settings → Plugins**. In the desktop app and the VS Code
  extension, choose the agent below the new task, then pick its model
  and reasoning effort where supported. Each agent remembers its own
  selection. Change either setting between turns to continue the same
  session with a different model or level.

- **Google Antigravity joins Codex and Claude Code as a local agent the
  assistant can hand work to.** Switch on **Google Antigravity CLI** under
  **Settings → Plugins**: the `antigravity` tool then runs a turn in the
  Antigravity CLI on your own Google sign-in, shows its commands and file
  edits live in its own tab, and returns a `session_id` a later call
  continues. TeXRA speaks the Agent Client Protocol to the CLI. The
  sign-in stays with the CLI.

- **A signed-in subscription pays by default.** A ChatGPT or Grok account
  in use now runs the models its plan serves without a switch to turn it
  on; the section's switch is now **Use an API key instead**, off by
  default. Settings → Models opens on Subscriptions, ahead of API keys, and
  the ChatGPT and Grok sections no longer carry an Experimental badge. A
  plan whose session ended still asks for a sign-in rather than billing a
  key. Signing out of the last account leaves no account in use, which is
  what turns the plan off; `texra auth <provider> logout --json` no longer
  reports `preferSubscription`.

- **Each task shows whose model it runs on.** A task's row carries the
  mark of the company behind its model (Claude, OpenAI, Gemini, Grok,
  DeepSeek, Kimi, Qwen and the rest), so a list of tasks on different
  models reads at a glance. Hover the mark for the model's name. A
  subscription's usage meter in the status bar leads with the same mark.

- **Several accounts per subscription.** Sign in to more than one ChatGPT
  or Grok account (a personal account and a work workspace, say) with
  **Add account** under Settings → Models → Subscriptions, or
  `texra auth <provider> login`. Each account has its own row; the one
  marked **In use** bills new tasks, and **Use** switches to another
  (`texra auth <provider> use`, or `/login` in the chat). A running task
  keeps its account. Signing out keeps the account listed so you can sign
  in to it again, and **Remove** forgets it; both are in the row's **⋯**
  menu. TeXRA never switches accounts by itself. Under each ChatGPT
  account, Settings shows the usage windows its replies reported since
  TeXRA started, with a link to ChatGPT's usage page. Before an account's
  first reply, TeXRA asks the Codex CLI for its limits when Codex is
  installed and signed in to the same account. Sign in again once
  after updating: sessions stored by earlier previews are not read.

- **GPT-6.3 Astra** accepts PDFs and audio recordings with an OpenAI API
  key. For long tasks, use `openai/gpt-6.3-astra+persistent` without a
  fixed effort. This beta gives Astra up to 24 hours per turn, including
  time waiting for tools. It bills your OpenAI API key even if you have a
  ChatGPT subscription and can use substantially more tokens.
- **Persistent reasoning in the model picker.** Choose **GPT-6.3 Astra**
  and select **Persistent (24h)** in the composer or in the terminal's
  `/model` or `/effort` menu. Choose a fixed effort to switch back.
  On standard GPT-6 models at OpenAI's default API endpoint, TeXRA now
  sends effort changes as conversation updates to preserve earlier reasoning.
- **Subscription access.** TeXRA checks which models your signed-in ChatGPT
  account offers. Grok sign-in uses a device code, and disconnecting asks
  xAI to revoke the token.
- **Model catalog.** Gemini Helium, MiniMax M4 and MiniMax M4 Highspeed,
  GLM 5.4 and Kimi K3.1 Pro Highspeed are available.

- **A background service runs your tasks.** On macOS and Linux the desktop
  app, VS Code windows and `texra chat` run their tasks in one per-user
  TeXRA service, so a task keeps running when its window or terminal closes
  and any other window or terminal can follow it live.
  `texra tasks start|list|attach|send|stop` and the chat's `/tasks` start
  and steer tasks from a terminal, `texra service status|stop|restart`
  manage the service, and `texra serve` runs it in the foreground. It starts
  when first needed and exits when idle. If it cannot be reached (and on
  Windows) each app runs its own tasks and says so; `TEXRA_NO_SERVICE=1`
  asks for that.
- **Tasks survive a restart or a crash.** Opening TeXRA lists the tasks a
  closed or crashed TeXRA left unfinished, each with its own Resume
  (`/resume`, `texra resume`); nothing resumes on its own. A resumed task
  continues from what it recorded: finished calls are not run again, and
  a call, script or helper agent cut off part-way is reported to the model
  as interrupted. A shell command an agent was running ends
  when TeXRA is force-quit or crashes.
- **Fork, rename and run again.** **Fork** (`/fork`,
  `texra resume <id> --fork`) opens a new task holding the conversation and
  leaves the original as it was; **Fork from here** on one of your messages
  forks before it, keeping its images. **Rename…** (`/rename <title>`) gives
  a task your own title. A finished chat's **Run again…** opens the New task
  form filled from it and starts a fresh chat with the system text and tools
  the original recorded, and the assistant's proposal card has **Edit** to
  change what it would start before approving it.
- **Scripts: the assistant writes code to call its tools.** It is sent the
  `script` tool and calls its other tools from JavaScript
  (`await tools.read_file({ path })`, `Promise.all`, loops, `try`/`catch`),
  in a sandbox, each call under the usual approvals. In a script,
  `subagent(prompt, options)` runs a helper agent defined on the spot,
  `self(prompt, options)` runs the assistant again, `program(name, args)`
  starts a program, and `searchTools` and `describeTool` find tools the
  agent was not sent. A script can run in the background and report when it
  ends. Its card lists its agents with their status and cost, and each
  agent's row opens its conversation.
- **Spend caps on child runs.** `subagent()`, `program()` and `self()`, in a
  script or called directly, in the foreground or the background, take
  `maxCostUsd`: a cap in USD on the child and every run it starts, kept for
  the child's whole life, a resume included. A child that reaches it is
  stopped and a waiting call fails as `BudgetExceeded`.
- **Agents manage their own work.** The `context` tool lets an agent read
  the messages its requests send and replace a range with its own summary;
  `wake` has it read a note it wrote at a later time; `resources` tells it
  the time, the models it can use and what they cost; and a file it writes
  with `memory` at `/memories/programs/<name>.js` is a program it can start
  as `own:<name>` from its next step. Any run in a project can message
  another with `executions send`, and an agent reports to whoever gave it
  the work.
- **Programs.** Besides `annotate` and `transcribe`, the Lean plugin has
  `prove` (completes the proofs in the `.lean` files you pass, checked with
  Lean's diagnostics), `lean-simplify` (brings them toward Mathlib quality
  under the same check), `blueprint` and `lean-search`.
- **Plugins.** Install Claude Code and Codex plugins from GitHub, a git URL
  or a folder with `texra plugin install`, `/plugins add` or Settings ›
  Plugins; all three apps see the same ones. A plugin stays off until you
  review and trust it, and a change to its files asks again. Its skills,
  commands, agents and tools appear under its name, in open conversations
  too. A plugin's hooks can add notes, block a tool call and keep an agent
  going one more turn, but never approve on your behalf. A plugin can carry
  programs (`programs/<name>.js`, started as `<plugin>:<name>`) and native
  code (`harness.mjs`), which loads while TeXRA runs once you trust it
  yourself and runs from a copy of the files you trusted. Agents get a `plugin_manager` tool, and switching a plugin on or
  off reaches open conversations at their next step.
- **MCP servers.** List local stdio servers speaking MCP 2025-11-25 in `~/.texra/mcp.json` (the
  shape of Claude Code's `.mcp.json`), or install a plugin that carries
  them. A plugin's servers are offered to the assistant while the plugin is
  on; a server listed only in `mcp.json` is offered to a run whose tools name
  it (`mcp__<server>__*`), and the assistant names none yet. Each call asks
  like a shell command, and a server does not inherit your API-key
  environment variables.
- **Settings in six pages.** Models, Agents, Plugins, LaTeX, Memory and
  General, with sub-tabs, and a gear in the TeXRA panel header.
  Plugins lists TeXRA's own plugins, installed ones and MCP servers in one
  place; connecting a model, the subscriptions and the API keys are on
  Models.
- **A calmer task panel.** "Task" and "agent" are the only nouns. A task
  shows one header with one Stop and one menu, a finished task says what to
  do next, deleting asks first, and the grants a task holds show as chips
  you can turn off.
- **A welcome page on the first run.** The extension and the desktop app
  open on one page that lists the model providers already usable (a ChatGPT
  subscription, an API key in your environment or project `.env`), offers
  the ways to connect another, and starts the setup assistant. In the
  desktop app it can also find the folders you worked in with Claude Code
  and Codex and open the ones you check as projects. It reads their session
  history only when you ask, and only where each session ran.
- **A dockable desktop workspace.** Arrange Agent, Files, editors, terminals
  and Browser in movable tab groups; layouts survive restarts and project
  switches. Each open project has one sidebar row with a status dot, its
  tasks listed under it; a task that needs you in another project raises a
  notification; **Switch Project** is in the command palette, and File ›
  Open Recent reopens closed projects.
- **Each project has a page that says what has been happening.** New Task in
  the desktop app, or the name of the project you are in, shows under the
  input which tasks wait for you and what they ask, which are running and with
  which agents, and how the latest ones ended, by day. Choose a row to open
  the task.
- **Past tasks are easier to find.** Search in the desktop app finds the
  tasks of every open project beside the commands, grouped by day, and offers
  the latest before you type; Bot's history is grouped the same way. The
  sidebar shows a project's 8 latest finished tasks until you choose **Show
  more**, puts an agent's name before what it is doing, and gives how long ago
  each task ran as "4h" or "3d".
- **Formulas are set properly** in a message you sent and in the text of a
  proposed task, where a fraction used to come out as its parts in a row.
- **Messages land sooner.** A message typed while a run works is read at its
  next model request; in the terminal chat, Shift-Tab holds one for the end
  of the turn. A message sent after stopping a tool is answered first, and a
  stopped or finished subagent takes a message.
- **Claude Opus 5.6 and Sonnet 5.6.** Both are in the starting model list, at
  the prices of the 5.5 models. Opus 5.6 is the default when Anthropic is the
  provider you set up, and Sonnet 5.6 runs Claude Code subagents. Anthropic
  requires 30-day data retention for Opus 5.6: if your organization uses zero
  data retention, turn on Opus 5.5 in **Settings → Models** instead.
- **Older models are gone.** TeXRA lists only the models their vendors still
  recommend. A chat, setting or script that names a removed one asks you to
  choose another; `texra models list --all` prints the current ids.
- **Models.** Claude Sonnet 5.5, Claude Haiku 5.5 and GPT-6.1 Sol (the
  default for new chats) are added. **OpenAI fast mode** sends requests on the fast tier
  at its prices. The Codex subagent's model is a setting (default GPT-6.1
  Sol). Long Claude conversations on Anthropic's own API send only the new
  messages after the first request, which shortens the wait for the first
  token. Where you add a key, TeXRA points out the API credits Claude and
  ChatGPT plans include.
- **One model list everywhere.** The launcher, the terminal's `/model` and
  the assistant's delegation list the same models: signed in to ChatGPT, every
  model the subscription serves appears without being enabled one by one,
  and a default model switched off in Settings › Models stays hidden.
  Turning on a subscription while signed out starts the sign-in, and a
  coding plan (Kimi Code, GLM Coding Plan) turns on only once its API key is
  set; TeXRA says which key to add.
- **History takes several times less disk.** Long tool output, attachments
  and prompts are stored compressed and once per project, and a script's
  code and the commands it runs are each stored once. `texra doctor
  --prune-storage` lists history left by deleted projects and old backup
  copies, and deletes them when you confirm. The tool cards of one reply
  now appear together as it arrives; in a conversation an earlier preview
  saved, a script's calls show after its card rather than grouped under it.
- **Usage logging is anonymous.** When on, it carries a random install ID
  instead of an account, and never prompts, paths or document text. It
  names a program only for a program TeXRA ships, and nothing for a chat. Opt out
  with `texra.telemetry.enabled: false`, `TEXRA_NO_TELEMETRY=1` or
  `DO_NOT_TRACK=1`; opting out now also covers subscription rounds.
- **Agent SDK: `@texra-ai/worldline` and `@texra-ai/llm` are published for
  the first time.** `@texra-ai/worldline` is the agent runtime TeXRA runs on:
  sessions with persistent history, resume, fork and approvals, and tools
  and plugins of your own. A run is started with its system text, the tools
  it declares, the instruction and the model, and a run's helper agents are
  written the same way or named from an installed plugin's agents. Its authoring
  surface is `@texra-ai/worldline/plugins` and the built-in plugins are
  `@texra-ai/worldline/builtins`. The store file and the environment
  variables it reads are named after the embedding app's settings namespace
  (`<namespace>.project-v1.db`, `<NAMESPACE>_APPROVAL_POLICY`). Project
  history starts fresh with v1 data rows. Earlier development builds'
  histories stay in their original files. `@texra-ai/llm` provides model
  access. Both packages need Node.js 22.22.2 or 24.15 and Effect 4.1.
- **Smaller additions.** Filters match every word in any order. More Unicode
  math converts to LaTeX, in `gather`, `multline`, `alignat`, `flalign` and
  `eqnarray` too. The VS Code LaTeX commands accept `.ltx` and `.latex`
  files. `write_file` creates missing folders. zsh completion completes
  model names. `texra` warns about a config value of the wrong
  type and suggests a mistyped flag or subcommand.

### Bug Fixes

- **A stopped answer says so in the terminal.** The transcript marks where you
  stopped it, so a sentence cut short does not read as the whole answer.
- **Every choice of a question can be read in a short terminal.** `↑` and `↓`
  scroll the options when a typed answer is allowed, and a request card no
  longer grows past the rows it has.
- **zsh completes commands after a global flag**, as in
  `texra --cwd ~/paper models <Tab>`.
- **An unreachable service is reported once**, not two or three times.
- **An RTF file that starts with a byte-order mark** is read as a document.
- **A note you leave when you reject an edit or a command reaches the
  assistant.** When a script made the call, the assistant read only that you had
  rejected it.
- **Typing never answers an approval in the terminal.** When a request opens in
  the middle of a word, the letters stay in your message, and the card takes
  keys after a short pause.
- **Another task opened from the terminal's agent list shows its own
  conversation.** The transcript used to stay on the chat's task while the
  status row described the other, and messages went to the wrong one. `Esc`
  goes back.

- **Lean diagnostics follow your edits.** After a `.lean` file changed, Lean
  could keep reporting on the text it first opened. Every check now reads
  the file as it is on disk. Refresh a file by hand only when one it
  imports has changed.

- **Long Claude conversations continue after compaction.** The newest Claude
  models refuse earlier thinking once the conversation before it changes, as
  it does after compaction, a fork or a plugin switch. TeXRA now has Anthropic
  leave that thinking out, and the conversation goes on.

- **A reply Claude declines or cuts short says so.** When Anthropic's safety
  classifier stops a reply, or it reaches the output limit inside a tool
  call, the turn ends with that reason and no tool runs. Until now the same
  request could be sent again, or the turn looked finished.

- **A conversation from an earlier preview opens and continues.** A
  stored record this version cannot read, such as a retry or approval
  request in an older format, is now skipped with a warning in the log.
  The rest of the conversation shows and resumes as before. Until now one
  such record made the whole conversation read-only, or refused the
  project's history outright.

- **Sign in with ChatGPT works with another account or workspace.** After
  a first sign-in, every later one reused the client OpenAI had registered
  for that account. Choosing a different account or workspace then stopped
  on OpenAI's page with "This app is only available to members of its
  workspace", and retrying failed the same way. Adding an account now
  registers TeXRA for the account you choose, and signing in again to an
  account uses that account's own registration, as OpenAI asks.

- **OpenAI API models answer again.** With an OpenAI API key, GPT models
  failed on the first message with "400 Encrypted content cannot be
  requested for persisted responses". OpenAI keeps the reasoning of a
  stored response, and TeXRA no longer asks for an encrypted copy of it.

- **The Claude Code tool asks the CLI whether it is signed in.** A launch
  used to look for the CLI's credential file or macOS keychain entry itself
  to decide whether a `claude login` session should win over an API key.
  It now asks Claude Code, without sending a request to Anthropic, so a
  credential kept anywhere the CLI knows of is found.

- **Preview updates reach the CLI and Desktop.** Preview builds now check
  for newer previews as well as stable releases. Stable builds stay on
  the stable channel.

- **Refreshing a sign-in no longer restarts model discovery.** The model
  list still updates when you change accounts or sign out.

- **The model picker respects your enabled models.** Signing in to ChatGPT
  narrows the list to the subscription models your account can use without
  adding models you left off. New chats default to GPT-6.2 Sol when you
  haven't picked a model. You can enable other models in Settings.

- **Your own `AGENTS.md` applies in every project.** `~/.texra/AGENTS.md`
  was read only when the project had no `AGENTS.md` of its own. Agents now
  read both, yours first and the project's after it.

- **The terminal's context gauge shows only context.** Before a task's
  first reply, the status bar showed a bare token count, such as `96`,
  which counted the call that names the session, not the context. It now
  shows the gauge (`17k / 1M (2%)`) once a reply reports it, as the
  desktop app and VS Code do.

- **A project's files can no longer run code when an agent starts in it.**
  A branch or folder name written as a template expression was evaluated
  while the system prompt was built, and the `PATH` or git settings in a
  project's `.env`, or a file-watcher command in its git configuration,
  chose a program the start-up `git` reads ran, all before anything was
  approved. Names are now plain text, and those reads use the machine's own
  `git` and environment.

- **Security: file tools no longer follow a symlink out of the workspace.**
  A path is checked where it physically lands, and the approval prompt names
  the real target.
- **Security: `web_fetch` no longer reaches into your network.** Loopback,
  private, link-local and cloud-metadata addresses are refused, for the
  first request and every redirect.
- **Security: one project's skill folders no longer open file access in
  another project** (desktop).
- **Credentials stay out of command output and the transcript.** Shell
  commands and the Claude Code and Codex agents no longer inherit the
  provider API-key environment variables. An Overleaf clone no longer stores
  your Git token in the remote URL; for a project cloned earlier, run
  `git remote set-url origin https://git@git.overleaf.com/<project-id>`.
- **An agent can only run the tools it was offered.** A call naming a tool
  you disabled or the agent does not declare fails as an unknown tool.
- **Stopping a run cancels its background response** at OpenAI or Google,
  where it kept running and billing.
- **Cost is counted right.** A task's cost includes every agent it started,
  each once, and the request that titles it. Long prompts are priced at the
  provider's long-context rate, and Gemini cached input at 10% of input. A
  call a subscription covered names the plan instead of "free", and the
  premium-pricing warning follows a model's price.
- **Compaction measures the whole conversation.** The trigger and the
  context gauge count the system prompt, tool definitions and attachments. A
  request the context window cannot hold is compacted and sent again instead
  of failing the run.
- **An answer the model could not finish says so**, naming the output limit
  or the content filter, and a failure a retry cannot fix no longer offers
  Retry.
- **Long histories stay usable.** A workspace with a few thousand runs no
  longer stalls for minutes when a session starts.
- **Skills outside the workspace are readable**, read-only, in every app.
- **LaTeX.** A reply that contains a code listing is no longer cut short, a
  Beamer deck whose last document was left unclosed keeps its frames, and a
  `%` inside `\url` or `\href` no longer hides the rest of the line when
  TeXRA reads citations and included files. **Settings › LaTeX** lists every
  tool found for each dependency with its path, ImageMagick beside
  GraphicsMagick when both are there.
- **Windows.** Git installed while TeXRA runs is found without a restart,
  Codex installs where TeXRA looks for it, Memory previews show, and the
  resume command the CLI prints pastes into PowerShell.
- **VS Code.** A hidden TeXRA view comes forward for every request, another
  extension's error is no longer reported as TeXRA's, diff previews for
  pending edits no longer pile up on disk, and clearing the agent commit
  name or email resets it to the default.
- **Desktop.** A file list on a stalled network mount no longer freezes the
  editor tree, and the selected session row is readable.
- **Terminal chat says what it is doing.** The header says whether the chat
  asks before it runs commands or approves them. A mistyped command such as
  `/exitt` is asked about instead of run as the closest one. A failed model
  request shows its reason under the headline. A machine without Lean no
  longer gets a list of missing Lean tools before the first reply.
- **A task reads the same in the terminal and the windows.** The cost in the
  terminal's status bar and `/status` is that of the task or agent on screen,
  with the agents under it. A row says "Waiting for input" in every list when
  an agent below it asks you something. The counts of what a task started
  leave out the agents its scripts call, which the script's own card lists.
  An exported trace's page is named as its task is.
- **A chat that answered while you were elsewhere is marked in the task list**,
  as one that finished is. A task you cancelled no longer is.
- **A Claude Code call shows its prompt**, and that it continues a session, as
  Codex and Antigravity calls do. The desktop terminal takes the editor's font
  size.
- **A cleared settings field goes back to its default** in the windows and in
  `/config`, and spaces around what you type are dropped. A cleared Compaction
  threshold or Automatic retries used to become 0; type 0 for that. A number
  outside the allowed range is refused with the reason and no longer changed to
  the nearest one.
- **A failed edit shows its error alone**, in the windows as in the terminal.
- **A plan has one name everywhere**: "Kimi Code subscription", "GLM Coding Plan
  subscription", "ChatGPT subscription". `texra models list` writes these and
  the other statuses as the windows do ("API key set").
- **Terminal chat.** Slash-command results no longer read as the model
  speaking, `/` forms span the terminal width, the edit approval card opens
  on the edit, and an Esc number chord no longer types its number.
- **A summary that fails is not paid for again on every step.** TeXRA waits
  until the conversation has grown, and says when a failed one cost something.
- **Damaged saved settings are reported at startup**, with where the old file
  was moved, and a command that only reads never moves it.
- **A Lean proof with `sorry` is caught** in current Lean versions, which quote
  the word differently.
- **Kimi Code never bills your Moonshot key by surprise.** If you turned the
  plan on and its key is missing, the model says so.
- **Claude Code tasks on a Claude subscription cost nothing in TeXRA's totals**
  and are named as such. They use the Anthropic key stored in TeXRA before the
  one in the environment, as other requests do.
- **Signing in and out.** `/login`, `/login status` and the settings page word a
  subscription the same way, the terminal copies the device code and no longer
  the link, a code that cannot be shown ends the sign-in with the reason, and
  signing out of Grok retries before giving up. On the desktop, the welcome
  page waits for the settings to load.
- **The desktop app's update notice works again**: it looks where the desktop
  installers are published.
- **Settings pages say that they are loading** until their data arrives. Skills
  and Models looked empty, and a subscription looked signed out.
- **Closing TeXRA no longer leaves tool checks running in the background**,
  and a re-check right after installing a tool finds it.
- **Programs that start without asking no longer read the project's `.env`**:
  search, version checks, LaTeX and Lean checks, recording and MCP servers.
  Give an MCP server its variables in the `env` of its `mcp.json` entry.
- **Editing a file that is not UTF-8 is refused** with a clear message. It
  damaged the bytes that could not be read.
- **Search keeps what it found** when part of a folder cannot be read, and says
  what it missed.
- **Web fetch refuses `localhost` names**, as it refuses private addresses.
- **Git commands ignore inherited variables** that point at another repository.
- **Model requests.** A reply that was billed but could not be used counts
  toward usage, an OpenAI overload is retried, and an attached file is uploaded
  again once the provider's copy has expired.
- **Programs and scripts no longer show a model** they do not use, and an agent
  that can start programs without the script tool sees all of them.
- **`texra setup`** picks the setup model and sends the first message itself.
- **`texra run --input <folder>`** takes the files the launch form takes. It
  skips `figures/` and `draft/` and does not follow links.
- **Images sent to OpenAI models** are resized to at most 5536 pixels a side.
- **Comment threads in VS Code** (`inline_comment`) work for tasks that run in
  the background service.
- **A Lean server that crashed** is replaced at the next Lean call.
- **A failed transcript export says why it failed.**
- **The Codex card recognizes an API key**, and the setup guide names
  `CODEX_API_KEY`, the variable Codex reads. Checking the Antigravity account no
  longer lets `agy` update itself.
- **A program's run no longer offers a resume** that always failed. A program
  cannot repeat work it had begun, so run it again. A conversation resumes as
  before.
- **Leaving a question unanswered.** Ctrl-C ends the command with exit code 130,
  or leaves the update prompt without opening the chat. Ctrl-D is no longer
  reported as a bug in TeXRA.
- **Leaving the terminal chat and coming back.** Ctrl-Z and `fg` keep what you
  typed and redraw after a resize, and the chat takes keys again after
  `kill -STOP`.
- **Keys typed early.** `/login` holds them until your accounts are read, and a
  bot review ignores what was typed before it could be read.
- **An attached task in `/tasks` scrolls** with PgUp and PgDn and follows its
  output.
- **`/plugins` asks for trust with the same card as the settings page**, and an
  enabled plugin can always be switched off.
- **Skipping a question can carry a note** (Tab) in the terminal.
- **One order of models** in `/config` and the settings page: by provider,
  newest first. `/resume` says when a task's model is not available and how to
  sign in or add a key.
- **Terminal fixes.** The caret in a long scrolled prompt is drawn in its place,
  zsh completion offers a repeatable flag again, a failed write of the input
  history is a notice in the chat, and one desktop notification is sent
  instead of two.
- **New shortcuts on Windows and Linux keyboards with AltGr.** Run Task is
  `Ctrl+F6` (`Cmd+F6`) and New Task is `Ctrl+Shift+F6` (`Cmd+Shift+F6`), which
  type no character on any layout. Other shortcuts work on layouts with dead
  keys.
- **Unsent work stays with its message.** A started task takes its files with
  it, closing a proposal's form gives back the task you were writing, a pasted
  image stays in the message it was pasted into, and a reply moved to the parent
  task joins what you had written there.
- **The New Task form shows pasted images** and waits until they are stored.
- **Desktop on Windows and Linux** has minimize, maximize and close buttons.
- **Desktop fixes.** The Files tree keeps its folders open when files change, a
  web link also opens in the browser on a middle click, and closing the window
  no longer waits for the update notice.
- **VS Code fixes.** "Open folder" opens the folder itself, a multi-line
  `\criticize` is underlined in full, and the old side of a Git diff is no longer
  taken for the file on disk.
- **Light high-contrast themes** are shown as light, and `%` inside a URL is not
  coloured as a comment.
- **A fatal error** shows the same message and issue link in every app.
