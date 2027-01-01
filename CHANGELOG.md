# Changelog

Changes in TeXRA 1.0 and later. Earlier versions are in the
[0.x changelog](https://texra.ai/changelog-0.x).

## Unreleased

TeXRA 1.0 puts the AI subscriptions you already have to work on a whole research direction.

- **Your subscriptions work together.** One task can use your ChatGPT plan, your
  Grok plan and your API keys, with a different one for each agent. Codex, Claude
  Code and Antigravity join with their own sign-in.
- **As many agents as the work needs.** Agents start agents of their own, up to
  1,000 from one script.
- **Tasks keep running** after you close the window, and can be resumed after a
  crash.
- **It finds recent papers and the responses to them** on Delphi.science. This is on
  from the start and sends the assistant's search words to delphi.science. Turn it
  off under **Settings → Plugins**.
- **MCP servers on the web work too**, in `mcp.json` and in plugins. Browser sign-in
  to them is not supported yet.
- **There is no TeXRA account.**

Everything below is relative to 0.40.10.

### Before you upgrade

- **Upgrading from an earlier preview?** This preview starts a fresh task history
  for each project. Earlier histories stay on disk in `texra.project-v1.db`. The
  new build writes to `texra.project-v109.db`. Research files are unchanged.
- **Check your settings once after an earlier preview.** Git identity, helper
  model, memory, provider addresses and regions, and the Kimi and GLM plan
  switches are back at their defaults. TeXRA now keeps every setting in
  `config.json`.
- **Your tasks start empty.** Conversations, app settings and remembered projects
  from 0.40 are not imported. They stay on disk, and your files and
  `.texra/config.json` are not changed. From 1.0 on, updates keep your history.
- **Enter your API keys and sign in again**, once. All three apps now share
  `~/.texra/secrets/`: one file per key, readable only by you, not encrypted. A
  custom provider address must be entered again too.
- **Agents run commands and edit files without asking**, and no setting changes that.
  If you had them ask before, in 0.40 or an earlier preview, they no longer do: a
  saved `"texra.approvalPolicy": "ask"` is ignored. Commit your files first.
- **The CLI needs Node.js** 22.22.2 or later in 22.x, or 24.15 or later.

### Breaking Changes

- **One assistant replaces the agents, workflows and teams.** Say what you want, and
  it edits your files in place, compiles them and shows a latexdiff. The document
  pipeline is gone, with `correct`, `polish`, `criticize`, `merge`, `paper2slide` and
  the other bundled agents, and so are **Accept**, the revisions list, custom agent
  files, agent teams and Goal mode. Six fixed procedures remain as programs:
  `annotate`, `transcribe`, `prove`, `lean-simplify`, `lean-search` and `blueprint`.
- **Instructions come from `AGENTS.md`.** Rename `.texrarules`. Agents read
  `~/.texra/AGENTS.md` first, then the project's.
- **Memory is two folders of Markdown files**, one for you and one for each project,
  with an index in `MEMORY.md`. The memory list, pinning, `texra memory` and
  `/memory` are gone.
- **The approval settings for edits, commands, Codex and Claude Code are gone.** TeXRA
  waits for you only when it has a question.
- **OpenRouter and GitHub Copilot are no longer supported.**
- **A lost ChatGPT or Grok sign-in stops the task** and asks you to sign in. It no
  longer bills your API key instead.
- **Models are named `provider/id@effort`**, such as `anthropic/claude-opus-5-5@high`.
  Short names such as `opus55` are not read. Models their makers no longer recommend
  are gone; `texra models list --all` prints the current ones.
- **Requests to Anthropic send the key as `Authorization: Bearer`.** Update a gateway
  that reads only `X-Api-Key`. OpenAI models always use the Responses API.
- **Zotero is now a skill.** Turn on **Enable skills for agents** under **Settings →
  Agents → Skills**. Skills from `.agents`, `.claude`, `.codex` and `.gemini` stay off
  until you turn on **Use imported skills**.
- **MCP servers must speak MCP 2026-07-28.** An older server does not start, and the
  task says which one to update.
- **A self-hosted Overleaf on `http` is refused** unless it is on your computer.
- **Conversations export to HTML and Markdown**, no longer to PDF.
- **Removed from the apps:** LaTeX formatting, word count, Compile TikZ Figures, Fix
  LaTeX Compilation Errors, Clean All LLM Output Files, the sample project, the
  walkthrough, the Create Agent wizard and the Agent Review panel. Ask the assistant
  for these, or use LaTeX Workshop. TeXRA no longer uses Pandoc or its own arXiv,
  Crossref and GitHub tools.

#### If you use the CLI in scripts

- **`texra run` runs every command and edit and never asks.** `--approval-policy` is
  gone and is now an error. The variable `TEXRA_APPROVAL_POLICY` is ignored.
- **`texra run` alone asks the assistant**, and `texra run <program>` runs a program.
  `--output`, `--output-dir`, `--reflect` and the `--auto…` options are gone. Files
  are edited in place.
- **JSON output changed.** The answer is under `output`, `runId` replaces
  `executionId` and `streamId`, and `usage.cost` replaces `totalCostUsd`. NDJSON
  marks a run with `run.activate` and `run.end`, one `usage` record is one model
  call, and the plugin records have `name`, `origin` and `path`.
- **`texra history list` drops `inputBasename` and `description`.** Read `title`.
- **Gone:** `texra init`, `login`, `logout`, `orchestrate`, `agents`, `multi-agent`,
  `memory`, `tools` and `install-github-action`, the options `--no-input` (use
  `--print`), `-V` and the sign-in option `--device` (Grok always shows a code), and
  `texra help <command>` (use `texra <command> --help`). An option given twice is an
  error.
- **In the chat**, `/api`, `/auth` and `/logout` are now `/login`, `/yolo` is
  gone, and `/tools` is `/plugins`. `Ctrl-C` stops the response; `Esc` no
  longer does.

### Features

#### Subscriptions and models

- **A signed-in subscription pays by default.** To pay with your key instead, turn on
  **Use an API key instead**.
- **Several accounts per subscription.** Add ChatGPT and Grok accounts under
  **Settings → Models** and choose which one is in use. TeXRA never switches by
  itself. Settings shows how much of a ChatGPT plan is left.
- **Codex, Claude Code and Antigravity can take a whole task**, with no API key.
  Choose one below the new task, or run `texra run --agent claude_code`. Claude
  Code now runs in its own auto mode, which refuses actions beyond the task.
- **Codex Cloud** runs a Codex agent in OpenAI's cloud, from your project's GitHub
  repository, for the assistant or for a whole task. Turn it on under **Settings →
  Plugins**.
- **New models:** Claude Opus 5.6 and Sonnet 5.6, GPT-6.2 Sol, which is the default
  for new chats, GPT-6.3 Astra with turns of up to 24 hours, Gemini Helium, MiniMax
  M4, GLM 5.4 and Kimi K3.1 Pro. Anthropic keeps Opus 5.6 requests for 30 days; use
  Opus 5.5 if your organization has zero data retention.
- **OpenAI fast mode** sends requests on the fast tier, at its prices.

#### Agents

- **The assistant writes a script to run many agents at once**, on any models you
  have, and only the answer returns to the conversation. The script's card lists its
  agents with their status and cost.
- **Answers are written to be understood.** The assistant builds its answer around the
  one or two ideas that matter and explains new terms. It has a fresh agent read long
  or hard results, and fixes what was unclear.
- **Formulas survive scripts.** A script takes text separately from its code, so LaTeX
  reaches your files exactly as written.
- **Scratch files stay out of your project.** Each agent keeps its scripts, intermediate
  results and test builds in a folder of its own, which is deleted with the task.
  **Open task folder** shows them.
- **Spending limits.** Say "spend at most $2 on each agent". The limit covers
  everything that agent starts.
- **It comes back by itself.** Ask it to check a job at 18:00, and the task continues
  then, with no window open on macOS and Linux.
- **Agents have names**: the label they were given, or a star's name such as Vega.
  Any agent can message another in the project, and the message appears in both
  conversations as "Vega → reviewer". Codex, Claude Code and Antigravity chats can
  too.
- **A subscription limit no longer ends the work.** The task says when the limit
  resets and continues by itself after it. Turn this off under **Settings → Agents →
  Advanced**.
- **A failed model request says what went wrong and what to do.** You see each
  automatic retry count down. If the retries run out, **Try again**, or `/retry` in
  the terminal, goes on from the same point.
- **It tells you what to do next, and you choose.** When a turn ends, two to four next
  steps stand over the input, the one TeXRA recommends first. Click one and it is sent;
  the pencil beside it puts it in your draft to change first. `↓` steps through them and
  `Enter` sends the one shown, also in the terminal. You can always write your own. The
  steps you did not take stay under the light bulb beside the input, and behind `↓` in the
  terminal. The steps look at the whole problem, not only the last answer: a different
  approach when the current one keeps needing repairs, or one idea that replaces several.
  For that the task's model also reads the titles and the start of the last answer of up
  to eight other tasks in the project. It sees which steps you took, and aims the next
  ones there. Each message you send costs at most one short extra request, and a long
  conversation your provider has not cached gets none. Turn the steps after a reply off
  under **Settings → Agents → Advanced**. **New Task** offers steps too: the one
  recommended in each of your three latest tasks, which goes on in that task, and one that
  maps the project into its memory.
- **Conversations in different open projects can message each other**, without asking
  you, and the answer comes back by itself.
- **The assistant can ask you a question and wait for your answer**, in the apps and
  the terminal chat. Before, questions were turned down by default. `texra run` still
  does, because nobody is there to answer.
- **A message you send is read at the agent's next step.** Until then you can edit or
  cancel it.
- **Programs of your own.** Ask the assistant to save a procedure, then run it by
  name.
- **Answers you can work with.** An answer can hold a live page: a curve that follows
  a slider, a surface you turn, a data set you filter. The assistant looks at what it
  drew before it answers, and your next message tells it which pages you used and how
  you left them. A page reads the project's files, in VS Code once you allow it, and
  loads nothing from the web.

#### Tasks

- **A background service runs your tasks** on macOS and Linux. Follow one from any
  window or terminal, with `texra tasks` or `/tasks`. Set `TEXRA_NO_SERVICE=1` to
  turn it off. On Windows each app runs its own tasks.
- **Resume, fork, rename, run again.** Interrupted tasks are listed, and nothing
  restarts by itself. Fork a task from its end or from any message you sent.
- **Each project has a page of its own** in the desktop app: which tasks wait for you,
  which are running and how the latest ended. Search finds past tasks in every open
  project.
- **History takes several times less disk**, and `texra doctor --prune-storage`
  removes what deleted projects left.

#### Apps

- **Bot** is one conversation for all your projects in the desktop app, and it
  answers in **Slack**. It starts and messages tasks, posts the files it writes and
  sends Slack messages as you at once, without showing you the text first.
- **A dockable desktop**: agent, files, editors, terminals and browser in movable
  tabs that each project remembers.
- **Desktop updates** download in the background on supported builds and install
  when you quit. In Settings → General → Updates, you can choose to be notified
  instead or turn off automatic checks.
- **A welcome page** shows which models you can already use and connects more. On the
  desktop it can also find projects you worked on with Claude Code and Codex.
- **Settings are reorganized** into Models, Agents, Plugins, LaTeX, Memory and
  General.
- **Plugins made for Claude Code and Codex** install from GitHub, a git URL or a
  folder. Each is on once installed, by you or by the assistant, and runs with your
  rights, so install only plugins you trust. A hook that answers `ask` does not stop
  the action.
- **Lean 4 and Wolfram** are plugins you can turn off. In VS Code, Lean no longer
  needs the Lean extension, only `lake` on your `PATH`.

#### SDK

- **`@texra-ai/worldline` and `@texra-ai/llm` are published for the first time.** TeXRA
  runs on [Worldline](https://texra.ai/worldline), and so can your own agents, on
  Node, on Bun or in a Cloudflare Durable Object.

### Security and privacy

- **A project's files can no longer run code when an agent starts in it**, through a
  branch name, `.env` or git configuration.
- **File tools do not follow a symlink out of the project**, and `web_fetch` refuses
  addresses on your own network, redirects included.
- **Commands, Codex and Claude Code no longer inherit your API keys.** An MCP server
  gets only the variables listed for it.
- **An Overleaf clone no longer stores your Git token in its address.** For a project
  you cloned earlier, run
  `git remote set-url origin https://git@git.overleaf.com/<project-id>`.
- **Usage logging is anonymous**, under a random install ID. It never holds prompts,
  paths or document text. Turn it off with `DO_NOT_TRACK=1` or in
  **Settings → General**.

### Bug Fixes

- **Costs are counted once and in full**: every agent a task started, long-context
  prices, and Gemini's cached input. Stopping a task also cancels the request still
  running at OpenAI or Google.
- **A conversation too long for the model is shortened and sent again** instead of
  failing.
- **An answer that was cut short or declined says so.**
- **A used-up plan or an empty balance is no longer mistaken for a passing rate
  limit**, whichever provider reports it. That includes Kimi Code's 5-hour and weekly
  limits.
- **Sign in** for Claude Code uses the command current versions have. TeXRA needs
  Claude Code 2.1.326 or later.
- **Claude Code's notebook edits** name the notebook they changed.
- **Lean checks read the file as it is on disk**, and a remaining `sorry` is caught in
  current Lean versions.
- **Projects with thousands of tasks open without a long wait.**
- **LaTeX:** an answer that contains a code listing is no longer cut short, and a `%`
  in `\url` or `\href` no longer hides the rest of the line.
- **Editing a file that is not UTF-8 is refused** instead of damaging it.
- **Windows:** Git installed while TeXRA runs is found without a restart, and the
  desktop window has minimize, maximize and close buttons.
