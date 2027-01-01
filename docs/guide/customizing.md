# Customizing

Say something once, and every agent follows it. Put this in a file called
`AGENTS.md` at the top of your project:

```markdown
- Metric signature is (-,+,+,+), and we set ħ = c = 1.
- Use the macros in macros.tex. Do not define new ones.
- Build with `latexmk -pdf main.tex`.
- Never edit files in data/.
```

That covers most needs. Rules for all your projects go in `~/.texra/AGENTS.md`. {#agents-md}

## Memory

```text
Remember that we label equations eq:section-name.
```

The assistant keeps notes about you and about each project, as Markdown files you can edit. **Settings → Memory** opens them, or turns memory off.

::: details Where notes are kept

They are outside your project, so they are not committed or shared. The assistant sees the first 16,000 characters of each folder's `MEMORY.md` with every request, and opens other notes when that index points to them. Notes are plain text, so do not put passwords in them.

:::

## Skills

A skill explains how to do one kind of task. Save this as `.texra/skills/referee-reply/SKILL.md`:

```markdown
---
name: referee-reply
description: Draft a reply to a referee report. Use when the user shares one.
---

Quote each point, answer it, and name the section that changed.
```

Turn on **Enable skills for agents** in **Settings → Agents → Skills**. The assistant then uses a skill when it fits.

::: details Use skills you already have

Skills in `~/.texra/skills/` work in every project. To include those of `.agents`, `.claude`, `.codex` and `.gemini`, turn on **Use imported skills**. TeXRA comes with `zotero`, `write-up` and `plugin-authoring`.

:::

## Plugins

TeXRA installs plugins made for Claude Code and Codex. Choose **Settings → Plugins → Add plugin**, or:

```bash
texra plugin install github.com/<owner>/<repo>
```

::: warning
A plugin is on as soon as you install it, and its programs run with your user rights. TeXRA does not ask you to review it, and later changes to its files load too, so install only plugins you trust. The assistant can also install plugins without asking.
:::

Opening or cloning a project never turns on a plugin it contains. To stop using one, turn it off in **Settings → Plugins**, or run `texra plugin disable <name>`.

Hooks work as in Claude Code, with one difference: a hook that answers `ask` does not make TeXRA ask you. The action goes ahead, and TeXRA logs a warning that names the hook. To stop an action, answer `deny`.

## MCP servers

Connect other applications in `~/.texra/mcp.json`, in the same format as Claude Code:

```json
{
  "mcpServers": {
    "notes": {
      "command": "node",
      "args": ["/path/to/server.js"],
      "env": { "NOTES_TOKEN": "..." }
    }
  }
}
```

A server on the web has an address instead of a command:

```json
{
  "mcpServers": {
    "library": {
      "type": "http",
      "url": "https://example.org/mcp",
      "headers": { "Authorization": "Bearer ..." }
    }
  }
}
```

Then ask for it: "start a helper with the tools `mcp__notes__*` and find my notes on anyons".

::: details Limits

Servers must speak MCP 2026-07-28. Signing in to a server in the browser is not supported: put its key in `headers`, or leave them out if it needs none. With `headers`, an address that is not on your computer must be `https`. A call stops after 60 seconds. Variables that look like credentials are passed only if you list them in `env`. A plugin can also bring a server, and then the assistant gets its tools directly.

:::

## Your own programs

```text
Save this as a program I can run on any chapter.
```

Then run it, in this project, whenever you like:

```bash
texra run own:check-chapter --input chapter3.tex
```

::: details Share a program

Put it in the `programs/` folder of a plugin. This one lists the TODO lines in its input files:

```js
// my-programs/programs/todo-list.js
export const description = 'List the TODO lines of each input file.';
export const uses = ['read_file'];

export default async (args, { inputFiles }) => {
  const found = [];
  for (const file of inputFiles) {
    const { output } = await tools.read_file({ path: file });
    for (const line of output.split('\n'))
      if (line.includes('TODO')) found.push(file + ': ' + line.trim());
  }
  return found.join('\n') || 'No TODO lines.';
};
```

```bash
mkdir -p my-programs/.claude-plugin
echo '{ "name": "my-programs" }' > my-programs/.claude-plugin/plugin.json
texra plugin install ./my-programs
texra plugin enable my-programs
texra run my-programs:todo-list --input paper.tex
```

The file must begin with `description` and `uses`, as plain quoted text. `uses` lists the only tools it can call. To start agents, add `subagent` and call it as in a [script](./agents.md#scripts).

:::
