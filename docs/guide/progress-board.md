<script setup>
import StatusDotLegend from '../.vitepress/components/StatusDotLegend.vue';
import ProgressLogHero from '../.vitepress/components/ProgressLogHero.vue';
import CliHistoryHero from '../.vitepress/components/CliHistoryHero.vue';
</script>

# Tasks view

The Tasks view is TeXRA's live view in VS Code and the desktop app for watching running tasks, inspecting tool calls and reasoning, reviewing generated files, and resuming or forking past tasks.

::: tip CLI
The CLI shows the same streaming reasoning, tool calls, and diffs in `texra chat`. Past tasks are shared across VS Code, desktop, and CLI: browse them with `texra history list` in the terminal or under **Tasks** in VS Code and the desktop app.
:::

::: info Background service
On macOS and Linux, tasks run through the shared background TeXRA service. A task continues running if you close the window, and another window or `/tasks` in a terminal can monitor it. If the service cannot start, the window runs tasks locally instead.
:::

<CliHistoryHero />

<p class="hero-caption">The same tasks listed in a terminal as tab-separated rows. Use <code>texra resume</code> to continue a stored task.</p>

## Opening the Tasks view

The Tasks view shares the **TeXRA view** with the New task screen. Select the TeXRA icon in the Secondary Side Bar; the **Tasks** button at the top left lists every task, and **+** starts a new task.

- **Automatic**: Opens automatically when you start a task.
- **Manual**: Run **TeXRA: Show Tasks** (`Ctrl+Alt+P` / `Cmd+Option+P`).
- **Editor tab**: Run **TeXRA: Open Tasks in Editor**, or pick **Open Tasks in Editor** from the panel's **⋯** menu.

<GuideIntroHero />

<p class="hero-caption">The Tasks view: header and live log on the left, output files on the right.</p>

## Layout overview

The Tasks view has two parts:

1. **Task list**: In the sidebar, **Tasks** opens it as a drawer; in an editor tab it stays docked on the left.
2. **Content area**: Header, conversation log, and generated files for the selected task.

## Task list

Lists stored tasks for the project, including tasks started from the CLI or desktop app.

- **Switching tasks**: Select a task's title to view its logs and status in the Content Area.
- **Renaming or deleting a task**: Each row's <wa-icon library="texra" name="ellipsis"></wa-icon> menu includes **Rename…** and **Delete task**; deleting permanently removes both the stored task record and its run folder. Double-clicking a title also renames it.
- **Metadata**: A row's second line shows the run label (assistant or program), when the task was last active, and the model, with an icon for the kind of task.

## Content area

This area shows the details for the task selected in the Task list.

### Header

The header summarizes and controls the selected task:

- **Task title**: Displays the title of the current task (select it to
  rename). Input files are listed in the files panel rather than on the task row.
- **Status indicator**: A colored circle shows the current status, with the status label beside it:

<StatusDotLegend />

<p class="hero-caption">Status indicator colors: green while running or completed, yellow while waiting for input or interrupted, gray when ready for the next message or stopped, and red on error.</p>

- **Token and cost summary**: A footer below the log shows the task's input and output token counts and its estimated cost, including the agents it started.
- **Header row**: Shows the **Tasks** button, the task's title, status and elapsed time, **Stop** while running (cancels the active request immediately where the provider supports it, or stops after the current API call finishes), **New task**, and the **Task actions** menu (`⋯`).
- **Task actions menu (`⋯`)**:
  - **All tasks**:
    - **Rename…**: Change the task title.
    - **Fork**: Branch the conversation into a new task (when the task can be forked), plus a link to each fork already made from it.
    - **Open task folder**: Reveal the run folder in run storage (`executions/<run-id>/`) to inspect generated files, compile logs, mirrored dependencies, and intermediate artifacts.
    - **Export conversation…**: Save the transcript as Markdown, HTML, or PDF.
    - **Copy diagnostics**: Copy the task's title, agent, model, status and task ID as plain text for bug reports or follow-up tasks.
    - **Delete task**: Remove the task once stopped.
  - **Chat tasks**:
    - **Compact conversation**: Summarize earlier turns.
    - **Run again…**: Open the New task form prefilled with the chat's model, instruction, skills, and images to start a fresh task.
  - **Global**: **Open Tasks in Editor** (or **Back to sidebar**).
- **After a task ends**: The composer is replaced by a completion bar with **Fork** (starts a new task from the conversation up to its last completed turn without modifying the original task) and, for interrupted tasks, **Resume** (continues from where the task stopped). Hovering over any of your messages after the first also displays **Fork from here**, which branches the conversation before that message and loads the message into the composer.

### Checking a launch

When the assistant proposes a helper agent or program, the card shows the model, instruction, and files. Select **Edit** (`e`) to adjust them before clicking **Approve**; select **Back to …** to return to the calling task while leaving the proposal pending.

### Auto-approval

Use an approval card's ▾ menu (**Approve all … in this task**) to
auto-approve a category of requests for the remainder of the task: **edits**,
**commands**, or **agent work**. Subsequent requests in that category proceed
without prompting. **Edits** and **commands** are independent; **agent work**
covers both, and disabling it re-enables prompts for all three categories.

Active auto-approval grants appear as amber chips in the task header
(**Auto: edits**, **Auto: commands**, **Auto: agent work**); select a chip's ×
button to revoke that grant. In the narrow sidebar, a single **Auto** chip
represents all active grants, and its × button revokes all of them. Use the
composer's **Approval** chip to set the initial policy for a new task. In the
CLI, `/status` lists active grants (`auto-approvals: edits, commands`) and
`/approval` revokes them.

### Context utilization

A **Context** gauge next to the token count shows how full the model's context window is, as tokens used, the window size, and a percentage. As usage approaches 100%, the conversation may be compacted automatically, or you can start a new session. An agent can also replace parts of its own context with text it writes (its `context` tool), for example a long tool output it no longer needs; the transcript shows this as **Agent edited its context** with the number of messages replaced and the tokens freed, and still shows the original messages.

### After a program run

A program's final message in the log contains the verification verdict and the
helper agent's report. To follow up in chat, start a **New task** and specify
the relevant files.

### Memory

When memory is enabled in the Settings **Memory** tab, agents save persistent Markdown notes about your preferences and project across sessions. Open **Settings → Memory** (via **TeXRA: Open Settings**) to access both memory directories. See the [memory guide](./memory.md) for details.

### Log content

This scrollable area displays the detailed, timestamped logs for the selected agent run.

- **Structure**: Logs are organized into expandable groups (e.g., `Round 1`). Response cycles are logged within the corresponding group. Select the arrow next to a group name to expand or collapse it.
- **Log levels**: Each line displays an icon indicating its severity. Debug-level entries and additional detail appear only when `texra.logger.debugMode` is set to `true` in `<project>/.texra/config.json` or `~/.texra/v1/global-storage/config.json`; TeXRA does not read VS Code settings.
- **Agent thinking**: Model reasoning appears in shaded **Thinking** blocks, showing intermediate reasoning steps.
- **Errors**: Errors are highlighted with diagnostic messages where available.

<ProgressLogHero />

<p class="hero-caption">The log: each row is color-keyed by severity (green for info/success, yellow for warnings, red for errors), with expandable nested detail and per-task IDs.</p>

The log content is the main source for diagnosing problems and seeing how TeXRA and the models process your requests. See the [troubleshooting guide](./troubleshooting.md) for more on using logs.
