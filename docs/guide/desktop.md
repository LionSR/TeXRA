<script setup>
import DesktopDownloadCard from '../.vitepress/components/DesktopDownloadCard.vue';
import { DESKTOP_RELEASE } from '../.vitepress/downloads.js';
</script>

# Desktop

Run all your projects from one window, and from your phone through Slack.

<DesktopDownloadCard />

<AppShot name="society" :beats="5" :width="1240" :height="690" alt="The desktop app: projects on the left, a task with its groups of agents in the middle, and their activity on the right." />

## Install

- **macOS**: open the `.dmg` and drag **TeXRA** into **Applications**. One build covers Apple silicon and Intel.
- **Linux, AppImage**: run `chmod +x TeXRA-*.AppImage`, then open the file.
- **Linux, `.deb`**: run `sudo apt install ./TeXRA-*.deb`.
- **Windows**: there is no signed installer yet. Use [VS Code](./vscode.md) or the [terminal](./texra-cli.md).

Older versions are on the <a :href="DESKTOP_RELEASE.releasePageUrl" target="_blank" rel="noopener">releases page</a>. To compile papers, also install [LaTeX](./installation.md).

On first launch, [connect a model](./models.md), open a folder and [ask your first question](./quick-start.md). **Run Setup Assistant** can guide you.

## Projects and layout {#layout-and-projects}

A project is a folder: a paper, code, data or all of them. Choose **+** beside **Projects** in the sidebar to open one. If you already use another coding agent, go to **Settings → Projects → Find my projects** to find the folders you used with it. TeXRA adds the folders you select and does not import their conversations.

Select a project's initials to show its tasks. The sidebar marks projects that are waiting for you. **Close project** in a project's **⋯** menu removes it from the sidebar and keeps its files and history.

The window is made of panes: Agent, Files, Editor, PDF, Review, Terminal and Logs. Use a pane's **⋯** menu to open another pane, split it or maximize it. Right-click a tab to move it. Each project remembers its layout.

**Activity**, at the top right of a task, lists its outputs, agents, background jobs, sources and plan. **Review** shows the edits waiting for your decision. Approving, resuming and forking work as described in [VS Code](./vscode.md#review-changes).

| Action              | macOS          | Linux, Windows |
| ------------------- | -------------- | -------------- |
| Search all commands | `Cmd+K`        | `Ctrl+K`       |
| New task            | `Cmd+Option+M` | `Ctrl+Alt+M`   |
| Open project folder | `Cmd+O`        | `Ctrl+O`       |
| Save                | `Cmd+S`        | `Ctrl+S`       |
| Show files          | `Cmd+Option+B` | `Ctrl+Alt+B`   |
| Show terminal       | `Cmd+J`        | `Ctrl+J`       |

## Bot

One conversation for all your projects. Ask Bot what is running, have it start work, or have it pass on a message:

```text
Which of my projects are waiting for me? In the tensor-notes project, start a task that checks the signs in Appendix B.
```

Before Bot opens or closes a project, starts a task or messages one, it shows you the project and the text. Nothing happens until you confirm. The task then runs in that project, with its own files and history.

Bot uses the model you choose in its conversation, including for Slack requests.

## Slack

Connect Slack to talk to Bot from your phone or another computer. The work runs on the computer where TeXRA Desktop is open, so keep the app running.

1. Open **Settings → Slack** and choose **Connect Slack**.
2. Approve the request in your browser. If you use **Copy sign-in link**, open the link on the same computer.
3. Send **@texra** a direct message, or invite it to a channel and mention it there.

A direct message continues your Bot conversation. In a channel, mention **@texra** once, then reply in the thread. Bot follows only messages from the connected account. Messages you type in TeXRA stay in TeXRA.

- **What Bot can read.** From a direct message, or from Bot in the app, it can search the public and private channels, direct messages and group chats that your account can access. From a channel, it can read only that channel. A channel request includes up to six nearby messages as context.
- **Who sees the answer.** Everyone in the channel sees Bot's replies, questions and shared files.
- **Approvals.** Buttons in Slack answer Bot's questions and approve tasks, for up to 24 hours. Only your account can use them. If you quit TeXRA first, ask Bot again.
- **Sending as you.** Ask in a direct message or in the app. Bot shows the destination and text, and sends only after you choose **Send**.
- **Files.** Attach PNG, JPEG, WebP or GIF images up to 8 MB. When Bot makes a file, choose **Send** to post it in the thread. This works for 24 hours, for unchanged files up to 8 MiB.

If your computer is offline, Bot says so in Slack after about five minutes. Requests wait up to 24 hours.

### Slack privacy

Slack traffic passes through TeXRA Cloud, a relay between Slack and your computer:

- Slack sends the relay message events from every channel **@texra** has joined. The relay discards the ones that are not for Bot.
- Your requests and button clicks are held until they are delivered, for at most 24 hours. Their content is then removed. Delivery receipts are kept for up to 24 hours.
- Searches, results, replies, outgoing messages and shared files pass through the relay.
- Until you disconnect, it stores your workspace and member IDs, the channel and thread IDs needed for replies, encrypted Slack tokens and a hash of this computer's credential.
- Your model provider receives the Slack content Bot uses.

Each Slack account connects to one computer at a time. **Disconnect** in **Settings → Slack** deletes your personal token and pending deliveries. The workspace's encrypted bot token stays while another account in that workspace is connected. Messages in Slack and conversations on your computer are not deleted.

## Background service

On macOS and Linux, tasks run in a background service shared by the desktop app, VS Code and the terminal. They continue after you quit the app, and you can watch them from any of the three.

The app that starts or resumes a conversation controls it, and the others can only watch. To continue it elsewhere, quit the app that controls it. If the service cannot start, TeXRA shows a warning and tasks run inside the app, so they stop when you quit.

## Updates and logs

TeXRA checks for a new version once a day. Choose **Download** to open the release page, then install it as before. Set `TEXRA_NO_UPDATE_CHECK=1` to turn the check off.

If something goes wrong, open **View → Show Logs**, or **Help → Open Logs Folder** to find the files. See also [Troubleshooting](./troubleshooting.md).
