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

On first launch, [connect a model](./models.md), open a folder and [ask your first question](./index.md#quick-start). **Run Setup Assistant** can guide you.

## Projects and layout {#layout-and-projects}

A project is a folder. Choose **+** beside **Projects** to open one. The sidebar marks the projects that are waiting for you.

Choose the name of the project you are in to see which tasks wait for you, which are running, and how the latest ones ended. Search finds a past task in any open project.

Open files, a terminal or the logs from a pane's **⋯** menu. PDFs and diffs open in their own pane when you select one. Each project remembers its layout.

::: details Shortcuts

| Action              | macOS          | Linux, Windows  |
| ------------------- | -------------- | --------------- |
| Search              | `Cmd+K`        | `Ctrl+K`        |
| New task            | `Cmd+Shift+F6` | `Ctrl+Shift+F6` |
| Open project folder | `Cmd+O`        | `Ctrl+O`        |
| Save                | `Cmd+S`        | `Ctrl+S`        |
| Show files          | `Cmd+Option+B` | `Ctrl+Alt+B`    |
| Show terminal       | `Cmd+J`        | `Ctrl+J`        |

:::

::: details Find projects you already have

**Settings → Projects → Find my projects** lists folders you used with other coding agents, and your local Orca projects. Conversations are not imported.

:::

## Bot

One conversation for all your projects:

```text
Which of my projects are waiting for me? In the tensor-notes project, start a task that checks the signs in Appendix B.
```

Bot starts the task, or sends the message, at once. It does not show you the text first or ask you to confirm.

## Slack

Talk to Bot from your phone. The work runs on your computer, so keep TeXRA open.

1. Open **Settings → Slack** and choose **Connect Slack**.
2. Approve the request in your browser, on the same computer.
3. Send **@texra** a direct message, or invite it to a channel and mention it.

Everyone in a channel sees Bot's replies there. Only you can give it work or answer it.

::: details What Bot can read and send

- **From a direct message or the app,** it can search every channel and conversation your account can access. **From a channel,** it can read only that channel.
- **It sends messages as you,** at once and without showing you the text first. It can do this only from a direct message or the app, and is told to send only what you ask for. Text it reads in Slack or in a file could still mislead it, so check what it sent.
- **Files:** attach PNG, JPEG, WebP or GIF images up to 8 MB. The files it writes in its own folder while it answers, up to 8 MiB each, are posted to the thread at once. In a channel, everyone there can open them.
- **If your computer is offline,** Bot says so after about five minutes. Requests wait up to 24 hours.

:::

### Slack privacy

Slack traffic passes through TeXRA Cloud, a relay between Slack and your computer:

- Slack sends the relay message events from every channel **@texra** has joined. The relay discards the ones that are not for Bot.
- Your requests and button clicks are held until they are delivered, for at most 24 hours. Their content is then removed. Delivery receipts are kept for up to 24 hours.
- Searches, results, replies, outgoing messages and shared files pass through the relay.
- Until you disconnect, it stores your workspace and member IDs, the channel and thread IDs needed for replies, encrypted Slack tokens and a hash of this computer's credential.
- Your model provider receives the Slack content Bot uses.

Each Slack account connects to one computer at a time. **Disconnect** in **Settings → Slack** deletes your personal token and pending deliveries. The workspace's encrypted bot token stays while another account in that workspace is connected. Messages in Slack and conversations on your computer are not deleted.

## Background service

On macOS and Linux, tasks continue after you quit the app. You can watch them from the desktop app, VS Code or the terminal. To continue one elsewhere, quit the app that started it.

## Updates and logs

TeXRA checks for updates when it opens and every six hours while it runs. Stable versions stay on stable releases. A preview also picks up newer previews.

TeXRA downloads updates in the background on signed macOS builds, Linux AppImages and signed Windows builds when available. When **Update ready** appears beside Settings, keep working. The update installs when you quit TeXRA and takes effect the next time you open it. On macOS, closing the window leaves TeXRA running.

To switch sooner, select **Update ready → Restart and install**. Save your edits and finish any work in the built-in terminals first. Tasks in the background service can finish on the previous version.

In **Settings → General → Updates**, choose **Automatic**, **Notify only** or **Off**. **Notify only** lets you decide when to download. **Off** leaves manual checks available. These choices apply to future updates. An update that is already prepared will still install when you quit.

To check now, choose **TeXRA → Check for Updates…** on macOS or **Help → Check for Updates…** on Linux and Windows. If you installed a Debian package, use your package manager. Unsigned local builds and releases without automatic updates offer a download link.

Set `TEXRA_NO_UPDATE_CHECK=1` to turn off update checks and downloads. If an update fails, select **Update failed** to retry or open the downloads page. For details, open **View → Show Logs** or see [Troubleshooting](./troubleshooting.md).
