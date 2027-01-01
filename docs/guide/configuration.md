# Settings

Change a setting once and all three apps follow it.

- **Desktop app:** open **Settings…** from the app menu on macOS, or from **File** on Linux.
- **VS Code:** run **TeXRA: Open Settings** from the Command Palette. TeXRA adds nothing to VS Code's own Settings editor.
- **Terminal:** run `texra config`, or type `/config` in a chat. `texra config show` prints the current values.

## What TeXRA asks you {#approval}

The assistant runs shell commands and edits files without asking. Commit your files before a large task, so that `git diff` shows every change and you can undo it.

It waits for you only when it has a question. Plugins that you or the assistant install run without asking too, and so do messages to tasks in your other open projects. [Bot](./desktop.md#bot) is the exception: it shows you the project and the text before it starts or messages a task.

`texra run` has nobody to ask, so it turns questions down and goes on.

There is no setting that makes TeXRA ask before every command and edit. Earlier previews had one: TeXRA now ignores a saved `"texra.approvalPolicy": "ask"`, and does not ask.

## Settings files

Most settings can also be written by hand:

| File                                     | Applies to                         |
| ---------------------------------------- | ---------------------------------- |
| `<project>/.texra/config.json`           | One project. You can commit it.    |
| `~/.texra/v1/global-storage/config.json` | All your projects on this computer |

```json
{
  "texra.model.retry.maxAttempts": 3,
  "texra.skills.enabled": true
}
```

Changes made in Settings are saved to the project file, except the settings that belong to you: those are saved outside the project folder, for this project or for all of them.

A command-line flag wins over an environment variable, which wins over the project file, which wins over your user file.

Because a project file can arrive with a cloned repository, it cannot set anything that belongs to you, such as your helper model or provider endpoints, and it cannot turn usage logging on. TeXRA ignores such keys and warns you. `texra doctor` lists these warnings, along with unknown keys and invalid values.

## Common settings

**Where** says which file can hold the key.

| Setting                            | Key                                      | Default              | Where                                |
| ---------------------------------- | ---------------------------------------- | -------------------- | ------------------------------------ |
| Default model in the terminal      | `texra.model`                            | Chosen by TeXRA      | Either                               |
| Helper model                       | `texra.helperModel`                      | Chosen by TeXRA      | User                                 |
| Automatic retries                  | `texra.model.retry.maxAttempts`          | `2` (`0` to `5`)     | Either                               |
| Continue when a usage limit resets | `texra.model.retry.atReset`              | `true`               | Either                               |
| Compaction threshold               | `texra.model.compactionThresholdPercent` | `75`% (`0` is off)   | Either                               |
| Agents at once                     | `texra.childRunConcurrencyBudget`        | `0` (your CPU count) | Either                               |
| Offer next steps                   | `texra.suggestFollowUps`                 | `true`               | User                                 |
| Enable skills for agents           | `texra.skills.enabled`                   | `false`              | Either                               |
| Enable memory                      | `texra.memory.enabled`                   | `true`               | User                                 |
| Mark agent commits                 | `texra.git.markCommits`                  | `true`               | User                                 |
| Default bibliography file          | `texra.bib.defaultPath`                  | None                 | Either                               |
| Maximum image size (px)            | `texra.maxImageDimension`                | `2000`               | Either                               |
| Share usage telemetry              | `texra.telemetry.enabled`                | `true`               | User; a project can only turn it off |

Write `texra.model` as `provider/id`; see [Models](./models.md). API keys never go in these files; see [Connect a model](./installation.md#setting-up-api-keys). For rules the assistant should follow, use [`AGENTS.md`](./customizing.md).

## Usage logging

TeXRA sends anonymous usage metadata for each model call: the model, provider API, billing route, token counts, cost at list prices, response time, time of the call, a task ID, the TeXRA version and the app. It includes the name of a built-in program, or `polish` when TeXRA polishes a draft message; a chat sends no name. It never sends prompts, document content, file paths or error text.

Records carry a random install ID shared by the three apps on your computer. There is no TeXRA account to link it to.

To stop all reporting, do any one of these:

- Turn off **Share usage telemetry** under **Settings → General → Privacy**.
- Set `"texra.telemetry.enabled": false` in either settings file.
- Set `TEXRA_NO_TELEMETRY=1` or `DO_NOT_TRACK=1` in the environment.
- In VS Code, turn off VS Code's own telemetry.

To reset the install ID, quit every TeXRA app and run:

```bash
sqlite3 ~/.texra/v1/global-storage/texra.db \
  "DELETE FROM current_value WHERE family = 'app-state' AND key = 'texra.telemetry.installId'"
```
