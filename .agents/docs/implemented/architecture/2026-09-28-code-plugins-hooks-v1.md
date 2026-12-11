# Code plugins v1: Claude Code hooks, out of process

Status: implemented (#13481)

Decision: an installed Claude Code or Codex plugin that ships hooks
(`hooks/hooks.json`, or the manifest's `hooks` field) can be enabled. Its
command hooks run as child processes speaking the Claude Code hooks protocol
unchanged: JSON on stdin, JSON or plain text on stdout, and the exit code. There
is no TeXRA hook format. A plugin with LSP servers (`.lsp.json`, the manifest's
`lspServers`) stays refused: `CODE_COMPONENTS` in `pluginManifest.ts` lists only
them.

The owner ruled that we consume the Claude Code layout as it is, so the boundary
for third-party code is the hooks protocol, typed at our edge by Zod, not a
typed Effect RPC schema. Typed RPC, `History.writer`, the open schema registry
and `PluginModule` wait until a named plugin cannot be MCP, hooks and data
(rulings ledger, "SDK and typed-RPC deferral (D11)"). Third-party code never
loads in process, trust is keyed on a content digest, approvals are decided in
core and recorded, and changes land at step boundaries.

## Events

The protocol module (`packages/harness/src/common/plugins/hookProtocol.ts`)
holds each event's stdin input and stdout output schema, and parses hook output
once. The `hooks.json` configuration, its matchers and the tool-name mapping are
in `packages/harness/src/common/plugins/hookConfig.ts`; the process runner is
`pluginHooks.ts` beside them, and the loop's points are in
`packages/harness/src/agent/runtime/loop/hooks.ts`.

| Event              | Where it fires in TeXRA                                         | What it may do in v1                  |
| ------------------ | --------------------------------------------------------------- | ------------------------------------- |
| `SessionStart`     | a root run's opening, `source: "startup"`                       | add context to the first user message |
| `UserPromptSubmit` | a root run's opening and each user follow-up that starts a turn | add context beside the prompt         |
| `PreToolUse`       | before a call's approval and body                               | deny, ask, allow, rewrite the input   |
| `PostToolUse`      | after a call that executed without error                        | add feedback beside the tool result   |
| `Stop`             | a root run's completed turn                                     | block the stop once (see below)       |
| `SubagentStop`     | a child run's completed turn                                    | block the stop once (see below)       |

`PreToolUse` takes part in one decision about the call
(`agent/runtime/loop/toolGuard.ts`), in this order, so that a permission covers
the operation that actually runs:

1. The hooks run over the input the model sent. `deny`, the deprecated
   `decision: "block"`, and exit code 2 deny the call, and the model reads the
   reason as the call's error result. When several hooks answer, one deny is
   enough.
2. An `updatedInput` replaces the input (a Claude Code tool's fields are read
   back as the harness tool's). The hook sees the input as the tool decodes
   it (a line range sent as an array is that range), and a rewrite keeps every
   decoded field the hook never saw, such as `grep`'s `literal`. Two different rewrites deny the call, and so
   does a rewrite the tool's schema refuses. The path checks, the prompt and
   the body all use the final input; the call as the model issued it stays
   recorded, so a script's replay still matches it.
3. The session's approval policy decides over the final input
   (`sessionPermission` in `toolGuard.ts`). `never`, or an ask with nobody to answer
   it, denies whatever a hook said. Otherwise a hook's `ask` makes the call ask
   a person, and its `allow` answers what the policy would have asked: a
   plugin runs hooks only after its trust digest is accepted, so this is the
   user's grant to the plugin. An `allow` about an input another hook rewrote
   is about a different operation and counts as no answer. `defer`, like no
   answer, leaves the call to the policy.
4. An ask is a request on the run, as every approval is; no hook waits for a
   person. A tool whose body opens its own request is asked about there, after
   its proposal exists, with what the hooks said: an edit's review before the
   edit is applied, a plan, a delegation proposal. A hook's `ask` forces that
   review, and no grant turned on while it waits answers it; only a person
   does. A question the body asks the user is not a permission check, so a
   hook adds no prompt to it.

A resumed run reads the hooks' answers and the rewrite from their
`hook.outcome` rows and never runs them again.

Context (`additionalContext`, and plain stdout on `SessionStart` and
`UserPromptSubmit`) reaches the model as a text part labelled with the event and
the plugin. For tool events it is placed after the tool result, and for prompt
events after the prompt. A `PostToolUse` `decision: "block"` adds its `reason`
beside the result. Exit 2 on `PostToolUse` shows stderr to the model, as the
reference says.

A `Stop` or `SubagentStop` hook blocks the stop with `decision: "block"` (its
`reason`, plus any `additionalContext`) or exit 2 (its stderr). The run then
goes on: its next turn opens with the reason as the instruction, in the batch
that records the hook, even in a one-shot headless run. A child's result settles
at the end of that turn instead. The block is honoured once. The stop that ends
a turn a block opened sends `stop_hook_active: true`, and a second block there
is recorded as ignored. That bounds the loop with no setting. A script run ends
with its script, so its stop always sends `stop_hook_active: true`.

Fields that v1 parses but does not act on are recorded as ignored and logged as
a warning: `updatedToolOutput`, `continue: false`, blocking a
prompt, a second block in a row, and `initialUserMessage`. `systemMessage` is
logged for the user. Every other event name in the reference is parsed and
ignored. Handler types other than `command` (`http`, `mcp_tool`, `prompt`,
`agent`) are also ignored, and so are `async` hooks and `shell: "powershell"`.
`texra plugin show <name>` lists all of these as unsupported.

Matchers follow the reference: `*`, an empty string, or no matcher matches
everything. A string of letters, digits, `_`, `-`, spaces, `,` and `|` is an
exact list. Anything else is an unanchored JavaScript regular expression. The
matcher is tested against both a tool's Claude Code name and its TeXRA name, so
`Bash` and `bash` both match. The `if` field is not evaluated. The hook then
runs for every call its matcher matches, which the reference allows when it
cannot tell what a command runs.

A TeXRA tool with a Claude Code counterpart reaches a hook as that tool:
`tool_name` is the Claude Code name, and `tool_input` is translated to the
fields the reference documents for it. A hook that checks `file_path` therefore
sees the path on a `Read`, `Write` or `Edit`. File paths are made absolute
against the workspace, as the reference promises. A field with no counterpart is
not sent. Every other tool, MCP tools included, keeps its TeXRA name and its own
input. `tool_response` on `PostToolUse` is TeXRA's result, not translated.

| TeXRA tool   | Claude Code tool | `tool_input`                                                                                                                                      |
| ------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bash`       | `Bash`           | `command`, `description`, `timeout`, `run_in_background` (same names)                                                                             |
| `read_file`  | `Read`           | `path` → `file_path`; `range.start` → `offset`; `range.end - range.start + 1` → `limit`                                                           |
| `write_file` | `Write`          | `path` → `file_path`; `content`                                                                                                                   |
| `edit_file`  | `Edit`           | `path` → `file_path`; `old_str` → `old_string`; `new_str` → `new_string`; `replace_all`                                                           |
| `glob`       | `Glob`           | `pattern`; `path` (absolute)                                                                                                                      |
| `grep`       | `Grep`           | `pattern`, `glob`, `output_mode`, `-A`, `-B`, `-C`, `-n`, `-i`, `type`, `head_limit`, `offset`, `multiline`; `path` (absolute); `literal` dropped |
| `web_fetch`  | `WebFetch`       | `url`, `prompt`                                                                                                                                   |
| `web_search` | `WebSearch`      | `query`; `max_results` dropped                                                                                                                    |

`stopReason`, `suppressOutput`, `terminalSequence`, `suppressOriginalPrompt` and
`classifierContext` are output controls v1 does not act on. Like the other
fields above, they are recorded as ignored and warned about.

Malformed output is never a silent default. Stdout that starts with `{` and ends
with `}` is parsed as JSON, and invalid JSON or a schema mismatch is a warning
with no effect. On `SessionStart` and `UserPromptSubmit`, other stdout is
plain-text context. Exit 0 is success. Exit 2 denies a `PreToolUse` call, adds
stderr beside a `PostToolUse` result, blocks a `Stop` or `SubagentStop` once,
and is recorded as ignored on `UserPromptSubmit` (prompt blocking is not
supported). Other non-zero codes warn with the first line of stderr, unless the
JSON is valid, in which case the JSON decides.

## Process lifecycle

A hook runs through Effect's `ChildProcess` in its own scope, inside the run
loop's fiber for the step, so interrupting the step closes it. Shell form (no
`args`) runs `/bin/sh -c <command>` on macOS and Linux. On Windows it runs under
`bash` from `PATH` (Git Bash). Without it, a shell-form hook cannot start:
`texra plugin show` and the trust prompt say so, and each run records it as
`unstartable`. The shell expands the placeholders (`${CLAUDE_PLUGIN_ROOT}`,
`${CLAUDE_PROJECT_DIR}`, `${CLAUDE_PLUGIN_DATA}`) from the environment, where
they are exported. Exec form runs `command` with `args` and no shell, with the
placeholders substituted as plain strings. The child is spawned detached, in its
own process group.

- The timeout is the handler's `timeout`, or the reference default (600 s, and
  30 s on `UserPromptSubmit`).
- On a timeout, an interrupt, or scope close, the whole process group gets
  SIGTERM, then SIGKILL five seconds later (the grace every child process
  gets, `runProcess` in `packages/harness/src/utils/system/execUtils.ts`). A
  grandchild the script started dies with it.
- Output is read until the hook exits, then for at most 250 ms more. A
  background child that inherited the pipes is not waited for: the scope closes
  and the group is killed whether or not the pipes reached EOF. A timeout does
  the same.
- Matching hooks for one event run concurrently, as in the reference.
- Output is capped at 10,000 characters per stream (the reference's cap for
  context).

## Environment and capabilities

- `cwd` is the workspace root. A run with no workspace runs no hooks and warns.
- The environment is built from scratch, never extended from the process:
  - `PATH` and `HOME` from the process;
  - `CLAUDE_PROJECT_DIR`, the workspace root;
  - `CLAUDE_PLUGIN_ROOT`, the plugin directory;
  - `CLAUDE_PLUGIN_DATA`, `<global storage>/plugin-data/<plugin>`, created on
    first use.
- No API key, no `NODE_OPTIONS`, and no other process variable reaches a hook.
- A Claude Code plugin declares no environment for hooks. The
  `CLAUDE_PLUGIN_OPTION_*` values come from `userConfig`, which TeXRA does not
  read, so v1 sets none.
- The capability a hook has is what its process can do as the user in the
  workspace. The trust prompt says so.

## Trust coverage

Enabling a hooks plugin goes through the trust flow that exists today. The
digest already hashes every file in the plugin. Two additions:

- **Each hook is classified as static or dynamic, conservatively.** There is no
  shell parser. Anything that is not clearly static is dynamic.
  - A shell-form command is static only when every word is plain: letters,
    digits and `_ . / : = + , @ % -`. That rules out quoting, `$` expansion,
    substitution, globbing, redirection and operators. The plugin root is
    allowed as `"${CLAUDE_PLUGIN_ROOT}"`, or unquoted when the root path is
    itself plain.
  - An exec-form command is static unless a word names `CLAUDE_PROJECT_DIR` or
    `CLAUDE_PLUGIN_DATA`.
  - In both forms these are dynamic:
    - a program that launches another (`env`, `xargs`, `npx`, `sudo`, `make`,
      `git`, …);
    - an interpreter (`sh`, `bash`, `node`, `python3`, …) given inline code
      (`-c`, `-e`, `-m`, …), or given no script by absolute path;
    - a relative path;
    - a program not found on `PATH`.
  - **Static:** the program and every path it names resolve without running
    anything. Resolution follows symlinks.
    - A path inside the plugin is covered by the digest.
    - A path that leaves the plugin is listed in the trust prompt with its
      resolved path, and its content hash, or its absence, joins the digest.
      Editing or creating it asks for trust again.
    - A program found on `PATH` is listed and pinned by path, size and date, as
      MCP server commands are.
  - **Dynamic:** what it runs cannot be pinned. The prompt shows the exact
    command text, labelled "cannot pin what this runs", with the reason. The
    digest covers that text, so a dynamic hook runs only after the user trusts
    it, and any change to its text asks again.
- **The prompt lists the hooks.** It shows each supported hook as its event,
  matcher and command, then the unsupported entries.

## Registry and step

A hook is a contribution of its installed plugin, read with the plugin at each
step: the step's pinned generation carries the installed plugins, and the step's
`StepTools` carries the hooks of the plugins that step accepted (`stepHooks`,
`loop/step.ts`). A tool call runs the hooks of the step that offered it. A
turn's prompt and stop hooks run under the run's current step. So enabling or
disabling a hooks plugin takes effect at the next step, as a tool switch does.

Each step records its hook set in its `tools.offered` row, each hook as
its event, plugin, hook id and trust digest (`PinnedHookSchema`). The row is written again whenever the set
changes.

A resumed response's pending calls are dispatched under the hooks that
response's step recorded. This mirrors `heldToRecord` for tools:

- Hooks still installed with the same identity run.
- Hooks added since do not run.
- A recorded `PreToolUse` hook that is gone or changed denies the call, and the
  step warns. Without it, a policy gate the call was offered under would
  silently disappear.

## Recorded rows

Each hook invocation writes one `hook.outcome` row on the run's history, through
the run's one writer (`RunCell.append`). The row carries:

- `point`: the event plus its site: `SessionStart`, `UserPromptSubmit:open`,
  `UserPromptSubmit:<follow-up id>`, `PreToolUse:<response id>/<call id>`,
  `PostToolUse:<response id>/<call id>`, `Stop:<turn>`. Call ids are unique only
  within one response, so the response id is part of the key;
- `event`, `plugin` and `hook`: the handler's position in the plugin's
  configuration;
- `durationMs`. `duration_ms` in `PostToolUse` input times the tool's body only,
  from after its approval and `PreToolUse`;
- `status`: `ok`, `blocked` (exit 2), `failed` (other non-zero), `timeout`,
  `malformed`, or `unstartable`;
- `exitCode`;
- the effect: `decision` with its `reason`, `updatedInput`, `context` text,
  and what was `ignored`;
- the first 2,000 characters of stderr, on failure only.

The run fold keeps the outcomes by point. Before running the hooks of a point,
the loop reads that map. A point already recorded is not run again: its recorded
effect is used. The rows of one point commit in one batch, so a point is
recorded in full or not at all.

- `SessionStart` and the opening's `UserPromptSubmit` commit in the opening
  batch.
- A follow-up's `UserPromptSubmit` commits in the batch that consumes the
  follow-up.
- `PreToolUse` commits before the call runs.
- `PostToolUse` commits with the call's `tool.result`.
- `Stop` and `SubagentStop` commit before the turn's `waiting` position.

The row kind is versioned like every other (`'hook.outcome'` in
`rowVersions.ts`). Its v2 records a `PreToolUse` hook's answer as `decision`
(`allow`, `deny` or `ask`) with its `reason` and any `updatedInput`, so a
resume acts on them without running the hook again.

## Refused or deferred in v1

- Typed-RPC code plugins (until a named plugin needs them).
- LSP servers.
- Every event other than the six above.
- The `http`, `mcp_tool`, `prompt` and `agent` handler types.
- `async` and `asyncRewake` hooks.
- PowerShell hooks.
- Output rewriting (`updatedToolOutput`) and prompt blocking.
- `SessionStart` with `source: "resume"`. The opening context is already in the
  recorded history.
- `transcript_path`: TeXRA keeps no transcript file, so the field is not sent.
- `CLAUDE_PLUGIN_OPTION_*`.
