# Memory

The assistant and its helper agents can save notes that persist across conversations. When you start a new chat, the assistant loads an index of those notes so you do not need to re-explain project context.

## What memory is for

Memory stores persistent facts about your preferences and your project rather than conversation history. Useful entries include:

- Conventions to follow (label prefixes, citation styles, notation choices)
- Project layout (figure directories, main document path)
- Past decisions that should remain fixed
- Known project issues (compiler quirks, package incompatibilities, problematic references)
- General preferences that apply across projects (spelling, tone, level of detail)

Memory does not store chat transcripts; in a new conversation, the assistant loads saved notes rather than replaying earlier sessions.

## Storage format and locations

Memory does not use a dedicated tool. Notes are plain Markdown files stored in two directories, which the assistant reads and edits with its standard file tools:

| Directory          | Scope                                 | Location                                                          |
| ------------------ | ------------------------------------- | ----------------------------------------------------------------- |
| **Your memory**    | User preferences across all projects  | `~/.texra/memories/`                                              |
| **Project memory** | Facts specific to the current project | `~/.texra/v1/workspace-storage/<workspace-name>-<hash>/memories/` |

Both directories are stored outside your repository, so cloned repositories do not include memory files and notes are never committed to version control. The VS Code extension, desktop app, and CLI share both directories.

Each directory has an index file, `MEMORY.md`, with one line per note. The index is the only part of memory loaded automatically: its current text is included in the assistant's instructions on every request, so a note written in one conversation is listed in the next, and a note written mid-task is listed on the next step. Individual note files are read only when an index entry matches the current task. Only the first 16,000 characters of an index are loaded, so keep each entry to one short line.

Rules that must always be loaded in full belong in [`AGENTS.md`](./customizing.md#project-instructions-agentsmd); use memory for notes the assistant accumulates across tasks.

## Enabling memory

Memory is **enabled by default**. To disable it, open **Settings** (Command Palette → `TeXRA: Open Settings`), go to the **Memory** tab, and disable **Enable memory for chat agents**. When disabled, agents do not receive access to the memory directories or their index files.

Memory requires file tools, so agents without file-reading access cannot use it. Writing a note follows the same approval policy as any other file edit: under **Ask**, you must approve each write; under the default **Auto-approve** setting, notes are written automatically.

## Reading and editing notes yourself

The **Memory** tab has two buttons, **Open your memory folder** and **Open this project's memory folder**. Because notes are standard Markdown files, you can read, edit, delete, or create them in any editor. To make sure the assistant loads a note you wrote, add a line for it to that directory's `MEMORY.md`.

In a task's view, a note the assistant writes appears as a file edit with its diff.

## Sharing across helper agents

Within a single run, the assistant and all helper agents it launches read and write the **same** two memory directories. A note written by a helper agent becomes visible to the assistant on its next step and persists into subsequent conversations.

The assistant can also store custom programs in the project memory directory: a file at `programs/<name>.js` is registered as `own:<name>` (see [the CLI guide](./texra-cli.md)).

## What not to store in memory

- **Temporary intermediate work**: Keep scratch notes in the agent's plan or current turn rather than in persistent memory.
- **Sensitive credentials**: Memory files are stored as unencrypted Markdown on disk; do not save secrets or credentials in them.
- **Auto-generated logs**: Run artifacts are already saved in run storage and do not need to be duplicated in memory.

## Related

- [Tasks view](./progress-board.md): monitor agent runs in real time, including the notes they read and write
- [Configuration](./configuration.md): full list of Settings tabs
- [Customizing TeXRA](./customizing.md): project instructions, skills, plugins, and custom programs
