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

| Platform | Artifact                                                                                                                                                                                                                                                                                                            | Notes                                        |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| macOS    | <a :href="DESKTOP_RELEASE.macDmg.href" :download="DESKTOP_RELEASE.macDmg.filename">Universal `.dmg`</a> ({{ DESKTOP_RELEASE.macDmg.size }}) · <a :href="DESKTOP_RELEASE.macZip.href" :download="DESKTOP_RELEASE.macZip.filename">Universal `.zip`</a> ({{ DESKTOP_RELEASE.macZip.size }})                           | Apple Silicon & Intel · Signed and notarized |
| Linux    | <a :href="DESKTOP_RELEASE.linuxAppImage.href" :download="DESKTOP_RELEASE.linuxAppImage.filename">`x86_64` AppImage</a> ({{ DESKTOP_RELEASE.linuxAppImage.size }}) · <a :href="DESKTOP_RELEASE.linuxDeb.href" :download="DESKTOP_RELEASE.linuxDeb.filename">`amd64` `.deb`</a> ({{ DESKTOP_RELEASE.linuxDeb.size }}) | Manual install/update                        |
| Windows  | x64 NSIS installer                                                                                                                                                                                                                                                                                                  | Coming soon (pending code signing setup)     |

On macOS, open the `.dmg`, drag **TeXRA** into **Applications**, and launch it. On Linux, make the `.AppImage` executable (`chmod +x TeXRA-*.AppImage`) or install the `.deb` with `sudo apt install ./TeXRA-*.deb`. For LaTeX system dependencies, see [Installation](/guide/installation).

## First run

<FlowSteps :steps="[
  { n: 1, icon: 'folder-open', title: 'Open a project', desc: 'Open your LaTeX or research project folder (File → Open Project Folder).', chips: [{ text: 'project folder', variant: 'info', icon: 'folder-tree' }] },
  { n: 2, icon: 'key', title: 'Connect a model', desc: 'Sign in with ChatGPT/Grok or add API keys under Settings → Models (or a project .env).', chips: [{ text: 'Models', variant: 'accent' }, { text: '.env', variant: 'info', icon: 'file-code' }] },
  { n: 3, icon: 'gear', title: 'Review settings', desc: 'Check Agents, Plugins, Memory, LaTeX, and General (Approval & Git) in Settings.', chips: [{ text: 'Settings', variant: 'accent' }] },
  { n: 4, icon: 'play', title: 'Start a task', desc: 'Ask TeXRA to tighten a section or check a proof and review the diff.', chips: [{ text: 'Tasks', variant: 'success', icon: 'list-check' }] }
]" />

On a fresh install the app opens on a **Welcome to TeXRA** page: the model providers that are already usable, the ways to connect another, and **Run Setup Assistant**. Under **Projects**, **Find my projects** reads where your Claude Code and Codex sessions ran (never what was said in them) and lists those folders; check the ones you want and **Open** adds them to the sidebar.

### Shared with VS Code and CLI

Opening the same project folder in the desktop app, VS Code extension, or CLI automatically shares:

- Project and user settings (`.texra/config.json` and `~/.texra`), plus `AGENTS.md`
- Saved API keys and subscription sign-ins (`~/.texra/secrets/`)
- Task history and generated outputs

### Layout and projects

The desktop app lets you arrange **Agent**, **Files**, **Editor**, **PDF**, **Review**, **Terminal**, and **Logs** in split panes whose layout persists across restarts and project switches.

Open projects appear in the **Projects** section of the left sidebar with a status dot; the active project's tasks appear in **Task history** below. Press `Cmd/Ctrl+K` to open **Commands** (or **Switch Project** for open projects), and use **File → Open Recent** to reopen closed projects.

### Background service

On macOS and Linux, the desktop app runs tasks through the shared background TeXRA service (starting it automatically if needed). Tasks keep running if you close the app and can be followed from `texra chat` (`/tasks`) or a VS Code window open to the same project. If the service cannot start, the app falls back to running tasks locally.

## Logs

TeXRA writes desktop logs to `texra-desktop.log`. Open **View → Show Logs** (or run **Show Logs** from **Commands**) to inspect them in-app, or **Help → Open Logs Folder** to reveal the log directory.

## Updates

Packaged builds check the public releases page on launch and notify you with a link when a newer version is available (updates are never downloaded or installed automatically). Set `TEXRA_NO_UPDATE_CHECK=1` to disable update checks.

## Related Docs

- [Configuration](/guide/configuration)
- [Troubleshooting](/guide/troubleshooting)
