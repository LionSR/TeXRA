# VS Code

Work with agents beside your editor, and review their edits as VS Code diffs. [Install the extension](./installation.md#vs-code) first.

## Open TeXRA

Open your project as a single folder. TeXRA cannot run tasks in a window with no folder or with several. The TeXRA view opens in the Secondary Side Bar, by default on the opposite side from the file explorer. If it is hidden, run **TeXRA: New Task** from the Command Palette.

TeXRA runs only in folders you trust. VS Code opens a new folder in Restricted Mode, where TeXRA is turned off. If you trust the files, choose **Manage** in the Restricted Mode banner, then **Trust**.

If no model is connected, the view shows the welcome page. [Connect a model](./models.md) there.

## Start a task

Choose **New task**, choose a model, and describe what you want:

```text
Check the proof of Lemma 3 in `main.tex`. List any missing hypotheses before you change anything.
```

Press `Enter` to start and `Shift+Enter` for a new line. You can paste images or attach files. While a task runs, send another message to redirect it.

Each task keeps its own conversation. Start a new one when the subject changes.

## Follow your tasks

**Tasks** lists the project's tasks under Waiting for input, Active, Interrupted and Recent. Select one to read its conversation, tool calls and results. While tasks are active, the status bar shows how many are running, or that one is waiting for you.

For more room, choose **Open Tasks in Editor** below the list. Double-click a task to rename it.

A panel below the conversation shows tokens, cost including subtasks, and how full the model's context is. When the context is nearly full, choose **Compact conversation** from the task's **⋯** menu, or start a new task.

## Review changes

<AppShot name="approve" :beats="1" :height="470" alt="A task waiting for approval to run latexmk, with Approve, Reject and Add a note." />

By default, TeXRA edits files and runs commands without asking. To decide each time, set **Settings → General → Approval** to **Ask**. TeXRA then shows a card before each edit or command:

- **Approve** (`y`) or **Reject** (`n`). Use **Add a note…** to tell the agent why you rejected it.
- **Open diff** (`d`) shows an edit as a VS Code diff. You can change the proposed text there before you approve it.
- **Preview PDF**, for LaTeX files, compiles the proposed version, or marks the changes with latexdiff.
- The menu beside **Approve** approves all edits, all commands or all agent work for the rest of the task. Approving agent work also covers edits and commands. An **Auto** label in the header shows what you allowed, and you can revoke it there.

Finished edits keep their **Open diff** button, so you can also review them afterwards. Commit before a large task to make its changes easy to undo.

TeXRA can also leave comments on lines of a file. **Reply** or **Resolve** them in the editor.

## Continue earlier work {#resume-and-fork}

- **Send a message** to continue a finished conversation.
- **Resume** an interrupted task from where it stopped.
- **Fork** a task to try another approach. The new task has the same history and the original does not change. To branch from an earlier point, hover over one of your messages and choose **Fork from here**.
- **Run again…**, in the **⋯** menu, starts over with the same request.

The **⋯** menu also exports a conversation to Markdown or HTML, opens the task folder and deletes the task.

On macOS and Linux, tasks continue after you close VS Code. If a task says it is open in another TeXRA window or terminal, close it there to continue it here. See [Background service](./desktop.md#background-service).

## Commands and shortcuts

| Command                            | macOS          | Windows, Linux  |
| ---------------------------------- | -------------- | --------------- |
| TeXRA: New Task                    | `Cmd+Shift+F6` | `Ctrl+Shift+F6` |
| TeXRA: Show Tasks                  | `Cmd+Option+P` | `Ctrl+Alt+P`    |
| Start the task or send the message | `Cmd+F6`       | `Ctrl+F6`       |

The Command Palette also has, under **TeXRA**: Open Tasks in Editor, Open Settings, Run Setup Assistant, Set API Key, Sign In with ChatGPT Subscription, Download arXiv Source, and Clone Overleaf/ShareLaTeX Project.

**Next:** [start many agents at once](./agents.md), or see [Troubleshooting](./troubleshooting.md) if something is wrong.
