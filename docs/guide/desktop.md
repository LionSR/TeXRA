<script setup>
import DesktopDownloadCard from '../.vitepress/components/DesktopDownloadCard.vue';
import FlowSteps from '../.vitepress/components/FlowSteps.vue';
import { DESKTOP_RELEASE } from '../.vitepress/downloads.js';
</script>

# Desktop App

The TeXRA desktop app is a standalone application for researchers who want the full TeXRA workspace without installing VS Code. It shares your settings (`.texra/config.json` and `~/.texra`), credentials (`~/.texra/secrets/`), and task history with the VS Code extension and the CLI.

<DesktopDownloadCard />

## Availability & installation

Preview installers for macOS and Linux are available now on the <a :href="DESKTOP_RELEASE.releasePageUrl" target="_blank" rel="noopener">GitHub releases page</a>.

| Platform | Artifact                                                                                                                                                                                                           | Notes                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------- |
| macOS    | <a :href="DESKTOP_RELEASE.macDmg.href">Universal `.dmg`</a> ({{ DESKTOP_RELEASE.macDmg.size }}) · <a :href="DESKTOP_RELEASE.macZip.href">Universal `.zip`</a> ({{ DESKTOP_RELEASE.macZip.size }})                  | Apple Silicon & Intel · Signed and notarized |
| Linux    | <a :href="DESKTOP_RELEASE.linuxAppImage.href">`x86_64` AppImage</a> ({{ DESKTOP_RELEASE.linuxAppImage.size }}) · <a :href="DESKTOP_RELEASE.linuxDeb.href">`amd64` `.deb`</a> ({{ DESKTOP_RELEASE.linuxDeb.size }}) | Manual install/update                        |
| Windows  | x64 NSIS installer                                                                                                                                                                                                 | Coming soon (pending code signing setup)     |

On macOS, open the `.dmg`, drag **TeXRA** into **Applications**, and launch it. On Linux, make the `.AppImage` executable (`chmod +x TeXRA-*.AppImage`) or install the `.deb` with `sudo apt install ./TeXRA-*.deb`. For LaTeX system dependencies, see [Installation](/guide/installation).

## First run

<FlowSteps :steps="[
  { n: 1, icon: 'folder-open', title: 'Choose where to work', desc: 'Chat with Bot or open a project folder.', chips: [{ text: 'project folder', variant: 'info', icon: 'folder-tree' }] },
  { n: 2, icon: 'key', title: 'Connect a model', desc: 'Sign in with ChatGPT/Grok or add API keys under Settings → Models (or a project .env).', chips: [{ text: 'Models', variant: 'accent' }, { text: '.env', variant: 'info', icon: 'file-code' }] },
  { n: 3, icon: 'gear', title: 'Review settings', desc: 'Check Agents, Plugins, Memory, LaTeX, and General (Approval & Git) in Settings.', chips: [{ text: 'Settings', variant: 'accent' }] },
  { n: 4, icon: 'play', title: 'Start a task', desc: 'Ask TeXRA to tighten a section or check a proof and review the diff.', chips: [{ text: 'Tasks', variant: 'success', icon: 'list-check' }] }
]" />

On a fresh install, the app opens to the **Welcome to TeXRA** page, which lists already-configured model providers, options to connect additional providers, and **Set up with Bot**. Bot checks model access and missing dependencies, asks before making changes, and helps you choose a first task. You can also ask for setup help in any Bot chat.

Choose **Open project settings** on the welcome page or go to **Settings → Projects**. Select **Find my projects** to search. TeXRA looks for local working folders in Claude Code, Codex, Antigravity, Kimi Code, Grok, and OpenCode session records. It groups matches by folder and skips projects already open. Review the paths, select the folders you want, and choose **Open**. This adds the projects to the sidebar without importing conversations. Use **Search again** to refresh the list.

### Shared with VS Code and CLI

Opening the same project folder in the desktop app, VS Code extension, or CLI automatically shares:

- Project and user settings (`.texra/config.json` and `~/.texra`), plus `AGENTS.md`
- Saved API keys and subscription sign-ins (`~/.texra/secrets/`)
- Task history and generated outputs

### Layout and projects

The desktop app lets you arrange **Agent**, **Files**, **Editor**, **PDF**, **Review**, **Terminal**, and **Logs** in split panes whose layout persists across restarts and project switches.

Choose **Bot** at the top of **Projects** to start without picking a folder. TeXRA opens `~/.texra/Personal` as a project and keeps it first in the list. Use **New Task** to try another model. Conversations have separate histories and share the project's files and any notes saved in [project memory](./memory.md).

Use a top-level Bot chat controlled by this window to work across projects. You can keep your conversation in view. With the **Bot** plugin on, you can also [choose Codex, Claude Code or Antigravity](./agent-integrations.md#bot-with-a-coding-agent) to manage projects with your existing CLI login.

- **Projects** (`projects`) lists open, remembered and recent folders. Adding a folder keeps the current project selected, including at the next launch. Showing a folder also selects it. Save edits and finish active work before closing a project. Closing removes it from the sidebar and keeps its files and history.
- **Execution history** (`project_executions`) lists runs in an open project, including completed subtasks. You can read conversation pages, a report or the list of edited workspace files.
- **Tasks** (`coordinate`) lets you check which tasks need attention, read their latest replies, start a task with Bot’s agent and model, choose another enabled agent, or send a follow-up to a task that accepts messages. A queued message still awaits a reply.

Review the destination and action before confirming any change. The receiving project applies its own permissions. A folder saved for next launch may be closed in this window. Ask Bot to open it before reading its tasks.

The sidebar shows each project with its initials. Use its **⋯** menu to start a new task or close the project. Closing a project keeps its task history. Hover over the initials or focus them with the keyboard to reveal the arrow that shows or hides its tasks. Press `Cmd/Ctrl+K` to open **Commands** (or **Switch Project** for open projects), and use **File → Open Recent** to reopen closed projects.

Open **Activity** at the top right of a conversation to see its plan, agents and running background work. Select an agent to open its conversation. Agents appear directly under the conversation that started them, even when a script launched them. If a job was interrupted, open it in **Activity** to inspect it and resume it when available. When a script or command finishes, it leaves **Activity**. Its summary stays in the conversation. Expand a script’s message to read its full result.

The cost next to the context gauge includes subtasks. Select it to see token counts and the billing route.

### Background service

On macOS and Linux, the desktop app runs tasks through the shared background TeXRA service (starting it automatically if needed). Tasks continue running if you close the app and can be monitored from `texra chat` (`/tasks`) or a VS Code window open to the same project. If the service cannot start, the app falls back to running tasks locally.

The window or terminal that starts or resumes a conversation controls it and its subtasks. Other clients can follow the transcript live. To continue elsewhere, quit the controlling client. The task keeps running and becomes available in the other client automatically. Other conversations in the project remain independent.

## Logs

TeXRA writes desktop logs to `texra-desktop.log`. Open **View → Show Logs** (or run **Show Logs** from **Commands**) to inspect them in-app, or **Help → Open Logs Folder** to reveal the log directory.

## Updates

Packaged builds check the public releases page on launch and notify you with a link when a newer version is available (updates are not downloaded or installed automatically). Set `TEXRA_NO_UPDATE_CHECK=1` to disable update checks.

## Related Docs

- [Configuration](/guide/configuration)
- [Troubleshooting](/guide/troubleshooting)
