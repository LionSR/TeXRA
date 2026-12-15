# Configuration

TeXRA uses its own settings system across the VS Code extension, desktop app,
and command-line interface. Configure TeXRA in its own Settings view or the
CLI's settings; TeXRA does not contribute product settings to VS Code's Settings editor.

## Open TeXRA settings

- **VS Code extension:** select the gear (**Settings**) in the TeXRA panel
  header, or run **TeXRA: Open Settings** from the Command Palette.
- **Desktop app:** open **Settings**.
- **CLI:** run `texra config`, or enter `/config` during a chat.

Settings has six pages, along its top row in VS Code and in a sidebar in the
desktop app. A page with more than one
section shows a second row of sub-tabs, and each sub-tab shows one section.
The last selected sub-tab on each page is preserved while Settings remains open.

- **Models**: **API keys**,
  **Subscriptions** (ChatGPT, Grok, Kimi Code, and the GLM Coding Plan), and
  **Models** (which models appear, and the helper model).
- **Agents**: **Skills**, and **Advanced** (compaction, retries, and
  multi-agent coordination).
- **Memory**: the memories TeXRA keeps across tasks.
- **Plugins**: extensions that provide tools or programs, including built-in
  plugins (such as Codex, Claude Code, Lean, and GitHub), installed Claude Code
  and Codex plugins, and MCP servers. Each plugin can be enabled or disabled.
- **LaTeX**: **Dependencies**, **Compile & diff**, **Formatting**, and, in VS
  Code, the recommended **VS Code settings**.
- **General**: **Appearance** (desktop app only), **Approval** (the approval
  policy and project-folder protection), **Privacy**
  (telemetry), and **Git** (Git commit attribution).
- **Projects** (desktop app only) finds local project folders from agent session history.

Commands such as **TeXRA: Model Settings**, **TeXRA: Approval Settings**, or **TeXRA: Git Settings**
open the matching section directly.

Commonly adjusted settings have UI controls in these views.
A few settings without UI controls, such as the maximum image size and debug
switches, use their defaults unless set in `config.json`. File-handling rules and other internal
implementation constants are not exposed as configuration.

## Configuration file locations

For an open project, all three apps read:

```text
<project>/.texra/config.json
```

User-wide values are stored in:

```text
~/.texra/v1/global-storage/config.json
```

Project values override user-wide values, and CLI flags / environment variables override saved values where supported. If `.texra/config.json` is unreadable (e.g., malformed JSON), TeXRA warns and ignores it until fixed.

Task history is stored separately in a local SQLite database (`texra.project-v1.db`) under `~/.texra` (TeXRA 1.0 starts with fresh state and does not migrate legacy JSON stores or `.vscode/settings.json`).

The JSON files use flat `texra.*` keys. For example:

```json
{
  "texra.skills.enabled": true,
  "texra.telemetry.enabled": false,
  "texra.model.retry.maxAttempts": 2
}
```

Prefer the settings views for ordinary changes: they validate values and place
them at the intended project or user scope.

The approval policy is the main exception to project scope: because
`.texra/config.json` can come from a cloned repository, TeXRA does not read
`texra.approvalPolicy` from it. It is stored per project in your user storage,
and a value in your user file applies to every project. The default goal budget and
user-wide provider switches (such as OpenAI fast mode) are likewise read only
from your user file. A project file that sets any of these is ignored with a
warning naming the key.
Usage logging (`texra.telemetry.enabled`) follows the same rule with one
exception: a project file can disable it (`false`), but cannot enable it
(`true` is ignored with the same warning).

## Model access and credentials

The **Models** page centralizes model access settings: provider API keys,
provider behavior, subscription sign-in (ChatGPT and Grok), and model
visibility. Under **Subscriptions → Coding plans** you can enter your Kimi
Code and GLM keys, choose the GLM region, and check usage. TeXRA cannot
infer a GLM subscription from a key alone. Turn on **Use GLM Coding Plan**
only for a key covered by that plan. TeXRA does not require a TeXRA account.

Saved provider keys and subscription tokens are stored in `~/.texra/secrets/` (shared across VS Code, the desktop app, and the CLI), not in JSON configuration files. Environment-variable keys are available to any TeXRA app launched with that environment.

## Project instructions (AGENTS.md)

Put standing instructions for a project, such as spelling conventions,
notation, or build commands, in an `AGENTS.md` file at the workspace root. The
assistant includes it in its instructions in every conversation. For personal
instructions that apply across all projects, use `~/.texra/AGENTS.md`. The
assistant reads the user file before the project file, so project instructions
take precedence when both specify a rule. Because Codex and other coding agents
also read `AGENTS.md`, a single project file works across tools. TeXRA does not
read other instruction filenames; rename any legacy `.texrarules` file to
`AGENTS.md`.

The entire file is included in every prompt, so keep it concise.

## Skills, tools, and privacy

The **Plugins** page controls which plugins and tools the assistant can use;
approval controls are under **General → Approval**; the skills toggle is on the
**Agents** page. The CLI exposes the same skills toggle from `/config` during a
chat. A disabled plugin does not add tools, programs, or instructions to
conversations.

The **General** page contains the telemetry switch. The environment
variables `TEXRA_NO_TELEMETRY=1` and `DO_NOT_TRACK=1` also disable telemetry.

### Usage logging

When telemetry is enabled, TeXRA records anonymous usage metadata: model, provider API, billing route, token counts, list-price cost, response time, timestamp, task ID, version, app, and built-in program name (or `polish`). Custom plugin names, prompts, document content, file paths, and error text are not sent.

TeXRA does not associate usage logs with an account; it uses a random install ID (`X-TeXRA-Install-Id`) shared across VS Code, the desktop app, and the CLI, and notifies you once on first run. Turning telemetry off stops all reporting.

To reset the install ID, quit all TeXRA apps and run:

```bash
sqlite3 ~/.texra/v1/global-storage/texra.db \
  "DELETE FROM current_value WHERE family = 'app-state' AND key = 'texra.telemetry.installId'"
```

## Goal mode

A goal is a script that runs the assistant in rounds until an objective is met.

**How each round works:**

- By default, each round forks from the conversation state at the time the goal started, receives the objective and the previous round's report, uses the assistant's tools, and returns a status: `done`, `keep going`, or `needs you`.
- When a round returns `done`, TeXRA does not accept it without verification. It launches a fresh judge agent (with no prior conversation history) that independently checks each requirement of the objective using tools.
- The judge marks each requirement `verified`, `failed`, or `unverified`, along with a reproducible check and its result.
- If no requirement fails, the goal completes. Otherwise, the next round receives the judge's findings and continues.
- A goal stops when it completes, when a round needs user input, when a round or judge fails or returns no verdict, or when the spend cap is reached. Its final summary reports the stop reason, the last round's report, and the judge's claims—review any `unverified` or `failed` claims yourself. Each judge counts toward the goal's spend.

**Starting and steering a goal:**

Approve a plan with **Run as goal** (press `r` in the terminal) to run it as a background script of the conversation. It auto-approves shell commands inside the goal (or all agent work, if you choose that), without modifying the conversation's approval settings. When the goal finishes, it posts its outcome (`completed`, or `paused` with the stop reason, round count, spend, and judge results) to the conversation. The built-in script module is `builtIn:goal` (which also exports `judge`), so custom scripts can call it directly or implement their own loop with [`self()`](./multi-agent-workflows.md).

**Spend cap and duration limits:**

You can request a budget for one goal, for example, “Run this as a goal with a $12 budget.” You can also ask for no spending limit. Check the amount before selecting **Run as goal**. Approving the plan alone does not start a goal.

The default budget is $5. To change it, set `texra.goal.maxCostUsd` in your user configuration to an amount up to $10,000. A value of `0` disables the default limit. A project cannot change this default.

TeXRA checks spending after each round, including failed rounds, judges and child agents. One round can take the total over budget. If the goal pauses for this reason, you can rerun it with a larger budget. There is no round limit. Each run has a 24-hour time limit, which starts again when you resume.

## File discovery

TeXRA uses built-in file extensions and exclusions when discovering inputs,
context, edited files, and media. Discovery has no user settings.

## LaTeX configuration

The **LaTeX** page provides settings for:

- how the latexdiff preview of an edit is drawn (only changed pages in diff
  PDFs, math markup in diffs);
- formatter selection; and
- inline criticism display (VS Code only).

The auto-compile and latexdiff timeouts are edited from the CLI's `/config`.

The `latexdiff` picture-environment pattern is built in and cannot be
configured.

Some rows recommend settings managed by VS Code or another extension, such as an
Explorer exclusion. Those rows are explicitly labeled and are separate from
TeXRA's native configuration.

## Per-task settings (webview interface)

Per-run controls in the task composer affect only the task being launched: the
model, the approval policy, and attached media. Configure persistent
preferences in Settings instead.

## Debugging

Save model requests and responses only while diagnosing a run. The option has
no row in Settings; set its key in a `config.json`:

```json
{
  "texra.debug.saveModelIO": true
}
```

It saves request messages, raw responses, and the final input prompt alongside
the execution's debug artifacts. These files can contain sensitive material;
turn the option off after the investigation.

## Troubleshooting

1. Open the relevant native settings view and confirm the displayed value.
2. Run `texra config show` in a project to inspect the CLI's resolved configuration.
3. Check `<project>/.texra/config.json` for a project override.
4. Check `~/.texra/v1/global-storage/config.json` for a user-wide value.
5. Remove a saved key to return that setting to its current default.

For feature-specific guidance, see [Models](./models.md),
[LaTeX tools](./latex-tools.md), [Agent integrations](./agent-integrations.md),
and [Memory](./memory.md).
