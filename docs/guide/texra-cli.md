# Terminal

Everything TeXRA does, in your terminal, your scripts and over SSH.

```bash
npm install -g @texra-ai/cli@preview
cd ~/papers/spectral-gaps
texra
```

Then ask for what you want, and name files as you would to a colleague.

## Install

You need Node.js 22.22.2 or later in the 22 series, or 24.15 or later. On macOS or Linux you can use Homebrew instead:

```bash
brew install texra-ai/tap/texra
```

Run `texra doctor` to check your setup, or `texra setup` for guided setup in a chat. `texra chat` checks for updates once a day. Set `TEXRA_NO_UPDATE_CHECK=1` to turn this off.

## Connect a model {#authentication}

There is no TeXRA account. Connect a model in one of these ways:

- In a chat, enter `/key` to save an API key, or `/login` to use a ChatGPT or Grok subscription.
- From the shell, run `texra auth chatgpt login` or `texra auth grok login`. Over SSH this shows a one-time code; add `--device` to ask for one yourself.
- Set the provider's variable, such as `ANTHROPIC_API_KEY`, in your environment or in the project's `.env` file.

`texra auth chatgpt status` shows the accounts you are signed in to. Run `texra models list` to see the models you can use. See [Models](./models.md) for providers.

## Chat

`texra` is short for `texra chat`. Useful options:

```bash
texra chat --model <model>          # choose the model for this task
texra chat --approval-policy ask    # ask before edits and commands
texra chat --bot                    # work across projects
texra --cwd ~/papers/other-project  # use another folder
```

By default TeXRA edits files and runs commands without asking. With `ask`, press `y` to approve a request, `a` to approve that kind for the rest of the task, or `Esc` to reject it.

Type `/help` for every command, or see the [reference](#slash-commands) below.

## Run one instruction {#running-one-instruction}

`texra run` does one piece of work, prints the reply and exits:

```bash
texra run --instruction "Find undefined symbols in main.tex and list them by section"
texra run -i main.tex -c referee-report.txt --instruction "Which referee points are still open?"
git diff | texra run -i - --instruction "Check these changes for sign errors"
```

::: warning
`texra run` never asks. It approves every edit and command, even when your policy is Ask. Commit first, or use `texra chat --approval-policy ask`.
:::

| Option                      | What it does                                                    |
| --------------------------- | --------------------------------------------------------------- |
| `--instruction <text>`      | What to do                                                      |
| `--instruction-file <file>` | Read the instruction from a file, placed before `--instruction` |
| `--input`, `-i`             | A file, folder or glob to work on. Repeatable; `-` reads stdin  |
| `--context`, `-c`           | A file to read but not change. Repeatable                       |
| `--model`, `-m`             | The model for this run                                          |
| `--cwd <dir>`               | The project folder                                              |

Inputs must be inside the project folder. If you stop a run with `Ctrl-C`, TeXRA prints the command that resumes it when it can be resumed.

### Running programs

A program is a fixed procedure that works on the files you give it. Name it after `run`:

```bash
texra run annotate -i main.tex
texra run prove -i Lemma.lean
```

A program needs at least one `--input`; an instruction is optional. See [Agents](./agents.md) for the programs and how to write your own.

## Background tasks

On macOS and Linux, a background service runs chats and background tasks, so they continue after you close the terminal. `texra run` stays in your terminal and does not use it.

```bash
texra tasks start --instruction "Check every citation in main.tex"  # prints an id
texra tasks list                                  # all projects, * means running
texra tasks attach <id>                           # watch; Ctrl-C detaches
texra tasks send <id> "Start with section 4"
texra tasks stop <id>                             # can be resumed later
```

You can shorten an id to any unique prefix. `texra service status` shows the service, and `stop` or `restart` controls it. Set `TEXRA_NO_SERVICE=1` to run everything in your terminal instead.

## History

History belongs to a project and is shared with the desktop app and VS Code.

```bash
texra history                             # list this project's tasks
texra history show <id> --full
texra history show <id> --export md > task.md   # or html
texra history delete <id>
texra resume <id>                         # reopen in the chat
texra resume <id> --fork                  # continue in a new task
```

A finished `texra run` can be read or forked, but not resumed.

## Settings

`texra config` opens the settings, and `texra config show` prints them. For one session, `--model` or `TEXRA_MODEL` overrides the saved model. See [Configuration](./configuration.md) for files and keys.

Other commands: `texra clone <project>` copies an Overleaf project ([Writing](./writing.md)), `texra plugin` and `texra skills` manage [plugins and skills](./customizing.md), and `texra completion zsh` prints shell completion (also `bash` and `fish`). Add `--help` to any command for its options.

## Scripting

Results go to stdout, and progress goes to stderr. Add `--quiet` to hide progress. Outside a chat, add `--no-input` so that a command never waits for you.

`--output-format` selects the format:

- `text` is the default. For `texra run` it is the final reply.
- `json` prints one document when the command ends.
- `ndjson` prints one JSON object per line as the work proceeds. Each has a `kind`. A run ends with `agent-result`, whose `result` holds `runId`, `outcome` and `output.response`.

```bash
texra run --output-format json --instruction "Summarize main.tex" | jq -r .output.response
```

| Exit code    | Meaning                                      |
| ------------ | -------------------------------------------- |
| `0`          | Success                                      |
| `1`          | The task failed                              |
| `2`          | Wrong command or option                      |
| `3`          | A model or network problem                   |
| `124`        | The operation was cancelled                  |
| `130`        | Interrupted or stopped                       |
| `129`, `143` | The terminal closed, or TeXRA was terminated |

## Chat reference

### Slash commands

| Command               | What it does                                        |
| --------------------- | --------------------------------------------------- |
| `/help`               | Show commands and keys                              |
| `/clear`              | Start a new task                                    |
| `/model`, `/effort`   | Choose the model or its reasoning effort            |
| `/models`             | Choose which models appear in the list              |
| `/key`, `/login`      | Add an API key or sign in to a subscription         |
| `/approval`           | Change the approval policy                          |
| `/status`             | Show the current task's state                       |
| `/plan`               | Show the current plan                               |
| `/resume`             | Open an earlier task                                |
| `/tasks`              | Watch and answer background tasks from all projects |
| `/compact`            | Shorten the conversation to free context            |
| `/fork`               | Continue in a new task with the same history        |
| `/rename <title>`     | Rename the task                                     |
| `/plugins`, `/skills` | Manage [plugins and skills](./customizing.md)       |
| `/config`             | Open settings                                       |
| `/exit`               | Leave the chat                                      |

### Keys

| Key         | What it does                                                 |
| ----------- | ------------------------------------------------------------ |
| `Enter`     | Send. During a response, the agent reads it at its next step |
| `Shift-Tab` | Send a message to be read when the current response ends     |
| `Ctrl-J`    | New line                                                     |
| `↑`, `↓`    | Earlier messages. `Ctrl-R` searches them                     |
| `Ctrl-T`    | Read the full transcript                                     |
| `Tab`       | List the task's agents                                       |
| `Esc`       | Close a panel, or go back to the parent agent                |
| `Ctrl-C`    | Stop the response, or exit when nothing is running           |
