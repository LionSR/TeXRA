# Customizing

Say something once, and every agent follows it. Put this in a file called
`AGENTS.md` at the top of your project:

```markdown
- Metric signature is (-,+,+,+), and we set ħ = c = 1.
- Use the macros in macros.tex. Do not define new ones.
- Build with `latexmk -pdf main.tex`.
- Never edit files in data/.
```

That covers most needs. Add the rest when you find yourself repeating
instructions.

| You want                                       | Use                                     |
| :--------------------------------------------- | :-------------------------------------- |
| Rules that always apply                        | [`AGENTS.md`](#agents-md)               |
| Facts the assistant should remember            | [Memory](#memory)                       |
| Instructions for one kind of task              | [Skills](#skills)                       |
| Tools and skills that someone else packaged    | [Plugins](#plugins)                     |
| A connection to another application or service | [MCP servers](#mcp-servers)             |
| The same procedure run on many files           | [Your own programs](#your-own-programs) |

## AGENTS.md {#agents-md}

Every conversation and helper agent gets the file in full. For rules that apply to all your projects, use `~/.texra/AGENTS.md`. TeXRA
reads both, and the project's file wins where they disagree.

## Memory

The assistant keeps notes between conversations in two folders, one about you
and one about the current project. To add something, say so: "remember that we
label equations `eq:section-name`". It also saves notes on its own.

Memory is on by default. Turn it off with **Enable memory** in
**Settings → Memory**. The same page has buttons that open both folders.

The notes are Markdown files that you can edit or delete. Each folder has an
index, `MEMORY.md`, which the assistant sees with every request. It opens a
note when the index suggests that it is relevant, so if you write a note
yourself, add a line for it to the index. Keep the index short, because only
its first 16,000 characters are read.

The folders are outside your project, so notes are not committed or shared with
coauthors. Put shared rules in `AGENTS.md`. Do not store passwords or keys in
notes, which are plain text.

## Skills

A skill is a folder with a `SKILL.md` file that explains how to do one kind of
task. Save this as `.texra/skills/referee-reply/SKILL.md`:

```markdown
---
name: referee-reply
description: Draft a reply to a referee report. Use when the user shares one.
---

Quote each point, answer it, and name the section that changed.
```

Skills are off by default. Turn on **Enable skills for agents** in
**Settings → Agents → Skills**, or in `/config`. The assistant then picks a
skill when its description fits the task. In the terminal, `/skills` applies
one to your next request.

TeXRA looks in `.texra/skills/` in the project, `~/.texra/skills/`, and
installed plugins. To include the skill folders of `.agents`, `.claude`,
`.codex` and `.gemini`, turn on **Use imported skills** under **Skill sources**.

Three skills are included: `zotero`, `write-up` for turning finished work into
a readable note, and `plugin-authoring`.

## Plugins

**Settings → Plugins**, or `/plugins` in the terminal, lists TeXRA's own
plugins and those you installed. Turn off what you do not use, and the
assistant no longer gets those tools.

TeXRA installs plugins made for Claude Code and Codex. Choose **Add plugin**,
or use the terminal:

```bash
texra plugin install github.com/<owner>/<repo>
texra plugin enable <name>
```

A plugin can add skills, commands, agents, MCP servers, hooks and programs. It
stays off until you review and trust it, and any later change to its files
needs a new review. To use one of its agents, ask for it by name, such as
`my-plugin:referee`.

A plugin can also include `harness.mjs`, code that runs inside TeXRA itself.
Restart TeXRA after you turn such a plugin on or off, or change it.

The assistant can install and turn on plugins for you. Under **Auto-approve**
it can do so without asking, unless the plugin contains `harness.mjs`. Choose
**Ask** if you want to review each one.

## MCP servers

MCP servers connect the assistant to other applications. TeXRA runs local
servers that communicate over standard input and output. It does not connect to
HTTP servers.

The simplest way to add one is a plugin that includes it. The assistant gets
its tools while the plugin is on.

You can also list servers in `~/.texra/mcp.json`, in the same format as Claude
Code's `.mcp.json`. **Open mcp.json** on the Plugins page opens the file:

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

The assistant does not get the tools of these servers directly. Ask it to use a
helper: "start a helper with the tools `mcp__notes__*` and find my notes on
anyons".

Calls to MCP tools follow your approval policy and stop after 60 seconds.
Variables whose names look like credentials are not passed to a server unless
you list them in `env`.

## Your own programs

A program is a JavaScript file that runs a fixed procedure on the files you
give it. The easiest way to get one is to ask: "save this as a program I can
run on any chapter". The assistant stores it with the project's memory as
`own:<name>`. You can ask for it in later conversations, or run it yourself:

```bash
texra run own:check-chapter --input chapter3.tex
```

To share a program, put it in the `programs/` folder of a plugin. This one
lists the TODO lines in its input files:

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

The file must begin with `description` and `uses`, written as plain quoted
text. `uses` lists the only tools the program can call. The second argument
also holds `instruction`, `contextFiles` and `mediaFiles`. To start helpers,
add `subagent` to `uses` and call it as in a [script](./agents.md#scripts).
