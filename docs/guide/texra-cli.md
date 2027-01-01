# Terminal

Everything TeXRA does, in your terminal, your scripts and over SSH.

```bash
npm install -g @texra-ai/cli@preview
cd ~/papers/spectral-gaps
texra
```

Then ask for what you want, and name files as you would to a colleague.

TeXRA edits files and runs commands without asking. Commit your files first, so you can undo its changes.

## Install

You need Node.js 22.22.2 or later in the 22 series, or 24.15 or later. On macOS or Linux you can use Homebrew instead:

```bash
brew install texra-ai/tap/texra
```

If something is wrong, run `texra doctor`.

## Connect a model {#authentication}

In a chat, enter `/key` to save an API key, or `/login` to use a ChatGPT or Grok subscription. There is no TeXRA account.

::: details From the shell or over SSH

- Run `texra auth chatgpt login` or `texra auth grok login`. Over SSH, Grok shows a one-time code. ChatGPT prints a link: forward its callback port, then open the link in your browser.
- Or set the provider's variable, such as `ANTHROPIC_API_KEY`, in your environment or in the project's `.env` file.
- `texra models list` shows the models you can use.

:::

## Chat

Enter `/help` for every command. The ones you need most:

- `/model` changes the model
- `/tasks` shows background tasks from all projects
- `/fork` tries another route from here
- `Tab` lists open tasks and their agents, and `Ctrl-C` stops the response

::: details All commands {#slash-commands}

| Command               | What it does                                          |
| --------------------- | ----------------------------------------------------- |
| `/help`               | Show commands and keys                                |
| `/clear`              | Start a new task                                      |
| `/model`              | Choose the model and its reasoning level              |
| `/key`, `/login`      | Add an API key or sign in to a subscription           |
| `/status`             | Show the current task's state                         |
| `/resume`             | Open an earlier task                                  |
| `/tasks`              | Watch and answer background tasks from all projects   |
| `/retry`              | Try again after a model request failed                |
| `/compact`            | Shorten the conversation to free context              |
| `/fork`               | Continue in a new task with the same history          |
| `/rename <title>`     | Rename the task                                       |
| `/plugins`, `/skills` | Manage [plugins and skills](./customizing.md)         |
| `/config`             | Open settings, and choose which models `/model` lists |
| `/exit`               | Leave the chat                                        |

:::

::: details All keys

| Key         | What it does                                                                                 |
| ----------- | -------------------------------------------------------------------------------------------- |
| `Enter`     | Send. During a response, the agent reads it at its next step                                 |
| `Shift-Tab` | Send a message to be read when the current response ends                                     |
| `Ctrl-J`    | New line                                                                                     |
| `↑`         | Take back a queued message, then earlier messages. `Ctrl-R` searches them                    |
| `↓`         | Step through the next steps the agent offers, then earlier ones. `Enter` sends the one shown |
| `Ctrl-T`    | Read the full transcript                                                                     |
| `Tab`       | List open tasks and their agents                                                             |
| `Esc`       | Close a panel, or go back from an agent or another task                                      |
| `Ctrl-C`    | Stop the response and take back what you queued; press twice to exit                         |

:::

## Run one instruction {#running-one-instruction}

`texra run` does one piece of work, prints the reply and exits:

```bash
texra run --instruction "Find undefined symbols in main.tex and list them by section"
git diff | texra run -i - --instruction "Check these changes for sign errors"
texra run annotate -i main.tex
```

The last one runs a [program](./agents.md#programs).

::: warning
`texra run` never waits for you. It turns down a question, or anything else that needs your answer. Commit first.
:::

::: details Options

| Option                      | What it does                                                    |
| --------------------------- | --------------------------------------------------------------- |
| `--instruction <text>`      | What to do                                                      |
| `--instruction-file <file>` | Read the instruction from a file, placed before `--instruction` |
| `--input`, `-i`             | A file, folder or glob to work on. Repeatable; `-` reads stdin  |
| `--context`, `-c`           | A file to read but not change. Repeatable                       |
| `--model`, `-m`             | The model for this run                                          |
| `--cwd <dir>`               | The project folder                                              |

For the assistant, inputs must be inside the project folder. A program also takes files outside it.

:::

## Use it in a script

Results go to stdout and progress to stderr:

```bash
texra run --output-format json --instruction "Summarize main.tex" | jq -r .output.response
```

::: details Formats and exit codes

`text` is the default. `json` prints one document at the end. `ndjson` prints one object per line as the work proceeds, and ends with `agent-result`, whose `result` holds `runId`, `outcome` and `output.response`.

| Exit code    | Meaning                                                |
| ------------ | ------------------------------------------------------ |
| `0`          | Success                                                |
| `1`          | The task failed, including on a model or network error |
| `2`          | Wrong command or option                                |
| `3`          | `doctor`, `auth` or `models` found a problem           |
| `124`        | `texra clone` was cancelled                            |
| `130`        | Interrupted or stopped                                 |
| `129`, `143` | The terminal closed, or TeXRA was terminated           |

:::

## Leave it running

On macOS and Linux, tasks continue after you close the terminal:

```bash
texra tasks start --instruction "Check every citation in main.tex"  # prints an id
texra tasks list                                  # all projects, * = open in the service
texra tasks attach <id>                           # watch; Ctrl-C detaches
texra tasks send <id> "Start with section 4"
texra tasks stop <id>                             # can be resumed later
```

::: details The background service

`texra service status` shows it, and `stop` or `restart` controls it. Set `TEXRA_NO_SERVICE=1` to run everything in your terminal instead. `texra run` uses the service when it is already running and never starts it. There, Ctrl-C stops the task, and `--source` is not available.

:::

## Continue earlier work

Your tasks are shared with the desktop app and VS Code.

```bash
texra history                             # list this project's tasks
texra history show <id> --full
texra history show <id> --export md > task.md   # or html
texra history delete <id>
texra resume <id>                         # reopen in the chat
texra resume <id> --fork                  # continue in a new task
```

A finished `texra run` can be read or forked, but not resumed. A program never
resumes: run it again.

`texra config` opens the settings. Add `--help` to any command for its options.
