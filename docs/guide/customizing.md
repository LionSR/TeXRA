# Customizing TeXRA

The assistant's built-in prompt and core tools are fixed. You can extend its
behavior in a project with the options below; each supplements the default
assistant rather than replacing it.

## Project instructions: `AGENTS.md`

Place project-wide rules that apply to every conversation (notation, macros,
journal style, build commands, and files that should not be modified) in an
`AGENTS.md` file at the workspace root. TeXRA includes this file in the
assistant's instructions for every conversation. See
[Project instructions](./configuration.md#project-instructions-agentsmd).

## Memory

The assistant can save notes about the project in memory and read them in later
conversations. See [Memory](./memory.md).

## Enabling and disabling plugins

**Settings → Plugins** (or `/plugins` in the terminal chat) enables or disables
each group of tools: web search, Lean, Wolfram, the Codex and Claude Code
integrations, multi-agent workflows, and more. Disabled plugins are excluded
from the assistant's tools and instructions.

## Skills

A skill is a directory containing a `SKILL.md` file with instructions for a
specific type of task. TeXRA includes five built-in skills (`arxiv` and
`zotero`, see [Research tools](./research-tools.md); `github`, see
[Agent integrations](./agent-integrations.md); `plugin-authoring`, for writing
a plugin with a native `harness.mjs`; and `write-up`, for turning completed
work into a readable note and testing it with a helper agent that has no prior
context from the run). TeXRA also loads skills from installed plugins, from
`.texra/skills/` in the project, from your personal skills directory, and—when
enabled—from `.agents`, `.claude`, `.codex`, and `.gemini` skill directories
alongside the project and in your home directory. Enable skills with **Enable
skills for agents** in the **Skills** section of **Settings → Agents**, where
you also choose the sources. In the terminal, `texra skills list` shows them
and `/skills` applies one to your next request. See
[Skills in the CLI guide](./texra-cli.md#skills).

## Install a plugin

TeXRA supports installing plugins published for Claude Code and Codex. A plugin
can provide skills, commands, agents, MCP servers, programs
(`programs/<name>.js`), and native TeXRA extensions (`harness.mjs`):

```bash
texra plugin install github.com/<owner>/<repo>
texra plugin enable <name>
```

Installed plugins remain disabled until you review and trust their contents (a
native `harness.mjs` extension loads from a snapshot of the trusted files when
TeXRA starts, so trusting, enabling, disabling or editing one takes effect the
next time TeXRA starts, and any modification requires re-trusting). In the terminal chat, you can also use
`/plugins add`; in the VS Code extension and desktop app, manage installed
plugins under **Settings → Plugins**. See
[Plugins in the CLI guide](./texra-cli.md#plugins).

Plugin agents are Claude Code subagent files (`agents/<name>.md`) containing a
name, description, optional tool list, and instructions in the body. While the
plugin is enabled, each agent is registered as `<plugin>:<name>` and can be
invoked by the assistant on request (for example, "have `my-plugin:referee`
read section 3"). An agent that does not specify a tool list receives the
default file, shell, and web tools, the standard built-in agent tools (`plan`,
`script`, `context`, and others), and the tools provided by all enabled
plugins.

## Write your own program

A program is a JavaScript file that executes a fixed procedure on the specified
input files. Placed in a plugin's `programs/` directory, it is registered as
`<plugin>:<name>` and can be invoked from the CLI
(`texra run <plugin>:<name> --input …`) or by the assistant on request. See
[Programs in a plugin](./texra-cli.md#programs-in-a-plugin).

The assistant can also create custom programs, save them in project memory, and
reuse them in later conversations. See
[Agent-authored programs](./texra-cli.md#agent-authored-programs).

## MCP servers

Model Context Protocol (MCP) servers defined by an installed plugin expose
their tools to the assistant while the plugin is enabled. See
[MCP servers](./agent-integrations.md#mcp-servers).

## Customizing behavior with instructions

You do not need a separate agent to change how a task is performed. Programs
take their scope and perspective from the instruction—for example, passing
"read as a referee for a physics journal and mark every unsupported claim" to
`annotate`. To chain multiple steps, ask the assistant directly (for example,
to run `annotate` and then address the flagged issues).

::: info If you used 0.40
Custom agent YAML files, the custom agents folder, the Agents library in
Settings, and editing built-in agents have been removed.
Move standing rules into `AGENTS.md`, checklists into skills, and repeatable
procedures into plugin programs. The skill collections listed on the
[Open source](./open-source.md) page are published as Claude Code plugins.
:::
