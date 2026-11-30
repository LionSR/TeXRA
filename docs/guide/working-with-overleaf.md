<script setup>
import OverleafCloneFlow from '../.vitepress/components/OverleafCloneFlow.vue';
import OverleafRoundTripFlow from '../.vitepress/components/OverleafRoundTripFlow.vue';
import OverleafEditActions from '../.vitepress/components/OverleafEditActions.vue';
</script>

# Working with Overleaf: a Git-based workflow

Overleaf's Git integration lets you clone an Overleaf project locally, run TeXRA and `latexdiff` in VS Code or the terminal, and push commits back to Overleaf for your coauthors.

::: tip Works from the CLI too
The clone → edit → push loop below works in the terminal as well. After
cloning, run TeXRA with the [`texra` CLI](./texra-cli.md) (e.g.
`texra run annotate --input main.tex`) instead of the VS Code panel, then commit
and push as usual.
:::

## Prerequisites

- Overleaf account with Git access enabled for your project (check Overleaf plans).
- An **Overleaf Git authentication token** (starts with `olp_`). Generate one from [Account Settings → Git Integration](https://www.overleaf.com/user/settings). See [Overleaf's token documentation](https://docs.overleaf.com/integrations-and-add-ons/git-integration-and-github-synchronization/git-integration/git-integration-authentication-tokens) for step-by-step instructions.
- Git installed locally. Install it using your platform's package manager:
  - **macOS:** `brew install git` (via [Homebrew](./installation.md#homebrew)), or run `xcode-select --install` to get git as part of the Xcode Command Line Tools.
  - **Windows:** Download the installer from [git-scm.com](https://git-scm.com/downloads), or install via `winget install --id Git.Git -e`.
  - **Linux (Ubuntu/Debian):** `sudo apt-get install git`.
- TeXRA installed as either the VS Code extension or the `texra` CLI
  ([installation guide](./installation.md)).

## Workflow steps

The Git workflow follows a round trip: clone or pull your project from Overleaf, edit it locally with TeXRA, and push your commits back.

<OverleafRoundTripFlow />

<p class="hero-caption"><code>git clone</code> or <code>git pull</code> copies the project locally for editing with TeXRA in VS Code; <code>git push</code> uploads your committed changes to Overleaf for your collaborators.</p>

### 1. Clone your Overleaf project

#### Option A: use TeXRA's clone command (recommended)

1.  In VS Code, open the Command Palette (<kbd>Ctrl/Cmd</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>) and run **TeXRA: Clone Overleaf/ShareLaTeX Project**.
2.  Paste the Overleaf project URL or 24-character project ID when prompted.
3.  Enter your Overleaf Git token (it begins with `olp_`). TeXRA saves it to `~/.texra/secrets/` so future clones can reuse it.
4.  The command runs `git clone` directly into your project root, so the cloned project becomes the repository you're working in. Make sure that folder is empty before starting.

<OverleafCloneFlow />

<p class="hero-caption">Select the command, enter the project URL or 24-character ID, and enter your <code>olp_</code> token, which is saved in <code>~/.texra/secrets/</code> for future clones.</p>

> **Token storage:** Reset the saved token at any time by removing its entry from `~/.texra/secrets/`. The token is never written into the clone's remote URL: after cloning, TeXRA passes it to your Git credential helper (such as the macOS Keychain or Git Credential Manager) so subsequent pulls and pushes authenticate automatically. Without a credential helper, Git prompts for credentials; enter the token as the password.

#### Option B: use the TeXRA CLI

Pass either the Overleaf project URL or its 24-character project ID, and
optionally the target directory (defaults to the current working directory if
omitted):

```bash
texra clone 0123456789abcdef01234567 ./project
```

The CLI requests the Git token without displaying it and saves the token in
TeXRA's local secret store. Later clones reuse the saved token. In scripts,
`--no-input` disables the prompt; the command then requires a token saved by an
earlier interactive invocation. Self-hosted ShareLaTeX project and Git URLs are
accepted by the same command.

#### Option C: manual terminal fallback

1.  **Overleaf:** Go to your project > **Menu** > **Git**. Copy the Git **clone URL** (`https://git.overleaf.com/YOUR_PROJECT_ID`).
    ![Overleaf Git Menu](/images/overleaf-git.png)
2.  **Local terminal:** Go to the local directory you want and run:
    ```bash
    git clone https://git.overleaf.com/YOUR_PROJECT_ID your-local-folder
    ```
    When prompted for a password, enter your Overleaf Git token (`olp_…`). For the username, enter any non-empty value (e.g. `git`).

### 2. Edit locally with TeXRA in VS Code

Open `your-local-folder` in VS Code and work with the assistant and its programs as usual. Optionally use LaTeX Workshop for local PDF previews ([LaTeX compilation setup](./latex-compilation.md)).

<OverleafEditActions />

<p class="hero-caption">The local editing steps: select a model, write instructions, run <code>Start task</code>, review outputs, and run <code>latexdiff</code> or accept changes.</p>

### 3. Commit local changes

As you work, commit changes often using VS Code's Source Control (<wa-icon library="texra" name="source-control"></wa-icon>) or the terminal:

```bash
# Stage changes (e.g., all modified files)
git add .
# Commit with a descriptive message
git commit -m "Refine methodology section with TeXRA"
```

### 4. Sync back to Overleaf

1.  **(Recommended) Pull:** Fetch and merge any changes made directly on Overleaf since your last pull:
    ```bash
    git pull
    ```
    Resolve any merge conflicts locally using standard Git tools.
2.  **Push:** Upload your local commits to Overleaf:
    ```bash
    git push
    ```
    Refresh Overleaf in your browser to see the synced changes.

## Important considerations

- **Merge conflicts:** Pull changes from Overleaf before pushing local commits to minimize merge conflicts.
- **Authentication:** Git may re-prompt for Overleaf credentials. If your token expires, generate a new one from [Overleaf account settings](https://www.overleaf.com/user/settings) (see the [token documentation](https://docs.overleaf.com/integrations-and-add-ons/git-integration-and-github-synchronization/git-integration/git-integration-authentication-tokens)).
- **Large projects:** Overleaf Git has size limits; keep them in mind for large projects.

## Next steps

- [Best practices](./best-practices.md): prompting, model selection, and workflow guidance.
- [LaTeX Diff](./latex-diff.md): change comparison in detail.
