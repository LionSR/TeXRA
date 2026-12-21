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

On a fresh install, the app opens to the **Welcome to TeXRA** page, which lists already-configured model providers, options to connect additional providers, any Claude Code, Codex, or Antigravity CLI found on your computer, and **Run Setup Assistant**. The setup assistant checks model access and missing dependencies, asks before making changes, and helps you choose a first task.

Choose **Find my projects** on the welcome page or under **Settings → Projects**. TeXRA looks for local working folders in Claude Code, Codex, Antigravity, Kimi Code, Grok, and OpenCode session records, and for the local projects you added to Orca. It groups matches by folder and skips projects already open. Review the paths, select the folders you want, and choose **Open**. This adds the projects to the sidebar without importing conversations. Use **Search again** to refresh the list.

### Shared with VS Code and CLI

Opening the same project folder in the desktop app, VS Code extension, or CLI automatically shares:

- Project and user settings (`.texra/config.json` and `~/.texra`), plus `AGENTS.md`
- Saved API keys and subscription sign-ins (`~/.texra/secrets/`)
- Task history and generated outputs

### Layout and projects

The desktop app lets you arrange **Agent**, **Files**, **Editor**, **PDF**, **Review**, **Terminal**, and **Logs** in split panes whose layout persists across restarts and project switches.

Choose **Bot** above **Projects** to continue your main conversation. Bot works in `~/.texra/Personal` and can help before you open a folder. **New Task** starts a separate conversation.

You can ask Bot what you decided last time. It can look up earlier conversations and project history, distinguish your messages from agent suggestions, and link back to Slack. With [memory](./memory.md) enabled, Bot can keep short notes about lasting preferences and decisions. Ask it to correct a note when a decision changes.

Choose Bot's model in the composer. The selection, including reasoning level, applies to this conversation, new Bot tasks and incoming Slack requests until you change it. Other projects and helper agents keep their own choices.

Use a top-level Bot chat controlled by this window to work across projects. You can keep your conversation in view. With the **Bot** plugin on, you can also [choose Codex, Claude Code or Antigravity](./agent-integrations.md#bot-with-a-coding-agent) to manage projects with your existing CLI login.

- **Projects** (`projects`) lists open, remembered and recent folders. Adding a folder keeps the current project selected, including at the next launch. Showing a folder also selects it. Save edits and finish active work before closing a project. Closing removes it from the sidebar and keeps its files and history.
- **Execution history** (`project_executions`) lists runs in an open project, including completed subtasks. You can read conversation pages, a report or the list of edited workspace files.
- **Tasks** (`coordinate`) lets you check which tasks need attention, read their latest replies, start a task with Bot’s agent and model, choose another enabled agent, or send a follow-up to a task that accepts messages. A queued message still awaits a reply.

Review the destination and action before confirming any change. The receiving project applies its own permissions. A folder saved for next launch may be closed in this window. Ask Bot to open it before reading its tasks.

The sidebar shows each project with its initials. Use its **⋯** menu to start a new task or close the project. Closing a project keeps its task history. Hover over the initials or focus them with the keyboard to reveal the arrow that shows or hides its tasks. Press `Cmd/Ctrl+K` to open **Commands** (or **Switch Project** for open projects), and use **File → Open Recent** to reopen closed projects.

Open **Activity** at the top right of a conversation to see its plan, agents and running background work. Select an agent to open its conversation. Agents appear directly under the conversation that started them, even when a script launched them. If a job was interrupted, open it in **Activity** to inspect it and resume it when available. When a script or command finishes, it leaves **Activity**. Its summary stays in the conversation. Expand a script’s message to read its full result.

The cost next to the context gauge includes subtasks. Select it to see token counts and the billing route.

### Slack

A direct message to **@texra** continues your main Bot conversation. Channel replies
stay in their original thread, with context from that channel.
You can ask about any open project without linking a channel to a folder.

1. In TeXRA Desktop, open **Settings → Slack** and choose **Connect Slack**.
   If you already use the bot, choose **Enable access** to connect your account.
2. Select your account in the workspace where TeXRA is available. If you use
   another browser, choose **Copy sign-in link** in Settings and open it on
   the same computer. After you approve in Slack, TeXRA opens automatically.
3. Keep Desktop running. Send a direct message to **@texra**, or invite
   **@texra** to a channel. Mention it once, then reply in the same thread.
   Only follow-ups from your connected Slack account reach your Bot.

On macOS, closing the window keeps TeXRA running in the background while
Slack is connected. Quitting the app pauses delivery. When you reopen it,
TeXRA checks for replies still waiting to go back to Slack.

Use the history button beside **Bot** to reopen a channel thread
or an earlier task. Requests waiting for your input come first. You can also
use **Search** to find a conversation by title or Slack channel. Select
**Bot** again to return to your main conversation.

When you ask for a project change, Bot can match a repository name
to its folder. Review the project and instructions in the same Slack thread.
Choose **Start task** for a new task or **Send message** to continue an existing
one. Choose **Open** on the linked task to bring it to the front on your
connected computer.

In TeXRA, select the Slack label on a message to open the original.
An older conversation may link to the thread only. Follow-ups you type
in TeXRA stay there. Messages between agents show the sender and recipient.

In a direct message or a local Bot chat, ask for a search across
the public channels, private channels, direct messages and group chats
you can access. Slack may also ask you to allow private search. In a
channel, Bot reads only that channel. With personal access enabled,
a request includes up to six earlier messages from the channel or thread
so you can refer to them. Attach a PNG, JPEG, GIF or WebP image up to 8 MiB
or ask about an earlier screenshot. Everyone in the channel can see the
replies, questions and any files you share.

Replies come from **@texra**. To send a message as yourself, ask in a
direct message or in Bot. Review the destination and text, then
choose **Send**. Only your account can answer a request for your tasks.
Bot can wait up to 24 hours for you to approve a message or task in Slack.
Keep the app running while you decide. If you quit before approving,
ask Bot to prepare the request again.

When Bot writes a file for your Slack request, choose **Send** to share it
in the original thread (up to 8 MiB). You can keep chatting and send the
file later. The button works for 24 hours from your request, as long as
the file stays unchanged.

Slack sends TeXRA Cloud events from channels the bot has joined. It queues
your requests and button clicks for up to 24 hours, removes the content
after delivery and keeps receipts for up to 24 hours. It remembers the
channel and thread IDs needed for replies until you disconnect.
Searches, results, replies and files pass through TeXRA Cloud.
The Slack tokens are encrypted in TeXRA Cloud. Your model provider receives
the Slack context used for a task.

Each Slack account connects to one computer at a time. **Disconnect** in
Settings removes your personal access and pending deliveries. Existing
messages in Slack and conversations on this computer stay in place.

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
