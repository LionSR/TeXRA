# The largest design problems: what the 2026-11-28 evening sweep left open

Date: 2026-11-28
Status: proposed
Origin: the scheduled evening sweep on `main` at `fb6308ea10`. Each part
lands what it can and records here what needs a design decision or more
room than one run.

## Harness tools and session layer

The part over the built-in tools (`packages/harness/src/tools/`) and the
session and process layer (`packages/harness/src/effect/`,
`packages/harness/src/platform/`) landed five changes: the executions route
table alone says where an action runs, one reader of what a run's workspace
files resolve from, the `Sessions` service built as a plain value, the
file tools' single-caller helpers inlined, and a tool's script value typed
and declared by one `returns` schema. What it found and did not land:

1. **`formatFileView`'s `maxLines` is an option for one caller.**
   `packages/harness/src/tools/formatting.ts` caps a view at 2000 lines;
   `read_file` takes the default, and the executions tool's file reads pass
   `Infinity`, so a generated file read through
   `/executions/{id}/files/{path}` returns every line while the same file
   read with `read_file` is cut. Dropping the option gives both the cap, a
   behavior change for the executions reads (a long file then ends with
   `...(truncated, N more lines)` and pages with `view_range`). Needs the
   owner's word on whether the executions read should be bounded.
   Landed 2026-12-15: the executions file reads are gone, and the option
   with them ([peer-parity note](2026-12-14-peer-parity-left-open.md)).

2. **The `workspace/` retry in `/executions/{id}/workspace-files/{path}`**
   (`readWorkspaceFile`, `packages/harness/src/tools/ExecutionsTool.ts`)
   accepts the form the CLI's history detail prints
   (`packages/cli/src/runtime/history.ts`), which the model never reads
   from the tool's own listing. It is a second spelling of one path for a
   surface the model does not see; deleting it refuses a path a person
   copied from `texra history show`. Left for the owner.
   Landed 2026-12-15: the route is gone; a run's summary lists its edited
   files by absolute path for `read_file`
   ([peer-parity note](2026-12-14-peer-parity-left-open.md)).

3. **A refused candidate whose reason is gone.**
   `HARNESS-line-range-one-field-name` in
   `.agents/docs/refuted-candidates.json` keeps `view_range` because the
   memory tool mirrors a provider's memory tool; that tool left with #15163
   (file-based memory), so `view_range` survives only on the executions
   tool, beside `read_file`'s `range`. The rename is still a model-facing
   change, so the entry wants a fresh ruling rather than a silent edit.

4. **The guide's script example reads a field no program returns.**
   `docs/guide/multi-agent-workflows.md` chains `program('edit', …)` results
   through `result.value.changes`; no listed program is named `edit`, and a
   child call's value carries only its end's `response`, `files` and
   `structured` with its run and spend (`ChildResultSchema`,
   `packages/harness/src/agent/runtime/delegation/agentChild.ts`). The
   example wants rewriting over a program that exists.
   Landed 2026-11-30: the example fixes the drafts with `agent(...)`
   calls, reviews them with the `annotate` program, and the guide names the
   fields a finished call resolves to.

## Plugin system

The part over `packages/harness/src/common/plugins/`, the native loader
(`packages/harness/src/tools/nativePlugins.ts`) and the hook runner
(`packages/harness/src/agent/runtime/loop/hooks.ts`) gave these facts one
owner: what a plugin runs, read once by its trust digest and listed by the
review from that read (`PluginRuns`, `pluginDigest.ts`); where a component
is read from (`readComponent`, `pluginManifest.ts`, with the path fields
decoded to a list at the manifest boundary); which hook output fields are
validated and not acted on (`NOT_ACTED_ON`, `hookProtocol.ts`); the plugin
subsystem's one error (`PluginError`, which `NativePluginFailed` duplicated);
and a call's hook point key (`callKey` in `callText`). Items 1, 2, 6 and 12
of `2026-11-21-plugin-system-red-flags-left-open.md` and item 1 of
`2026-11-28-data-shapes-left-open.md` were re-read on this commit and still
stand as written; nothing below repeats them.

1. **An install record stores skill roots that only a manifest-less plugin
   reads.** `InstalledPlugin.skills`
   (`packages/harness/src/shared/schemas/installedPlugin.ts`) is written at
   install and rewritten by every update (`installFromRoot`, `updatePlugins`
   in `installedPlugins.ts`), but skill discovery reads the reread plugin's
   `skills` (`packages/harness/src/skills/skillSources.ts`), and the record's
   copy is read back only as `readPlugin`'s fallback on a reread
   (`pluginTrust.ts`, `installedPlugins.ts`), the
   stand-in for a plugin with no manifest of its own. For every plugin with
   a manifest the field is a second, unread copy of a derived fact.
   Proposal: store only what stands in for a manifest (the marketplace
   entry's declared skill paths, relative), or nothing when the plugin has
   a manifest, and stop rewriting it on update. Risk: the record is the
   stored `plugins.installed` value, which has no version; an existing
   record would fail its decode (the same hold as item 3 of
   `2026-11-25-data-shapes-left-open.md`, which this would join).

2. **A listing that cannot read its plugin restates every field as
   empty.** `listPlugins` (`pluginTrust.ts`) answers an unreadable plugin
   as a full `PluginListing` with zero counts, empty lists, `native: null`
   and `trusted: false` beside `problem`, so every reader (the CLI's
   `plugin list`, the TUI's `/plugins`, the settings page's
   `buildPluginRows`, `plugin_manager list`) shows the zeros unless it
   checks `problem` first. Proposal: a union of the read listing and
   `{ record, problem }`, so a reader cannot show counts it does not have.
   Risk: four readers in three hosts change in one commit; the CLI and
   app controller readers belong to other parts of this sweep.
   Landed 2026-12-08: the listing is that union, and so is the settings
   row; every reader branches once.

3. **`plugin_manager enable` reads and digests the plugin up to four
   times.** Its rule that native code a person trusted and then disabled is
   enabled again only on a person's answer (`PluginManagerTool.ts`) reads
   `InstalledPlugins.review` (one read, one digest, the review lines), then
   `InstalledPlugins.enable` reads and digests again, and builds the review
   again when not trusted. The second read is the one the write binds to,
   so it cannot go; the first could if `enablePlugin`'s `confirm` were told
   why it is asked. Risk: that is an option for one caller's rule, which
   the guide refuses unless the rule moves into `enablePlugin` for every
   caller, and there the person enabling in the CLI or the settings page
   would be asked twice. Owner's call.
   Landed 2026-12-08: one read, carried through the enable
   (`readRecordedPlugin`, `enableAsRead`); the tool's rule hands the read
   in as not trusted, so the person is asked once and the trust recorded
   is what they were shown.

4. **A plugin's MCP server name is cut back out of its tool prefix by
   pattern.** `pluginManifest.ts` names each server
   `plugin_<plugin>_<server>`; the trust review's `describeServer`
   (`pluginTrust.ts`) recovers `<server>` with `/^plugin_[^_]+_/`, which
   holds only while a plugin name cannot contain `_` (`SkillNameSchema`).
   Proposal: keep the server's own name on the resolved plugin beside the
   prefixed one. Small; left because `McpServerConfig` is shared with the
   user's `mcp.json` servers, which have no prefix.

### Checked and declined

- **One reader for the user's `~/.texra/mcp.json` and a plugin's
  `.mcp.json`.** The plugin file takes the servers bare or under
  `mcpServers`, as Claude Code's does; the user's file requires
  `mcpServers` (`McpConfigFileSchema`, `packages/harness/src/tools/mcp/mcpConfig.ts`).
  One schema would make the user's file accept a shape it refuses today.
- **The hook handlers' `if` collected in `configuredHooks`.** `hooksOf`
  walks a configuration a second time for them, but over every event and
  matcher group, the ones `configuredHooks` skips included; folding the
  walk in adds a branch to each early `continue` and saves nothing.
- **`readInstalledPluginLoad`'s six callers.** Re-read: the catalog, a
  program's launch, a plugin agent's launch and the three skill reads are
  separate entry points (item 11 of the 2026-11-21 note).

## CLI runtime

The CLI part gives one owner to four facts each command decided again: the
task-id refusal (`requireTaskId` in `packages/cli/src/runtime/history.ts`),
the history export and delete outcomes (worded once in
`packages/cli/src/commands/history.ts`), a doctor row's id and name (named
once in `buildDoctorReport`), and `texra init`'s interactive-terminal test
(`interactiveTerminalFailure`). What follows changes what a user sees, so it
needs a decision first.

1. **`texra config` tests the terminal three ways.** Bare `texra config`
   routes to the view when stdin and stdout are TTYs; `config edit` refuses
   when stdin or stdout is not a TTY or `TERM=dumb`; every other interactive
   command refuses through `interactiveTerminalFailure`
   (`packages/cli/src/runtime/terminal/terminalRequirements.ts`), which also
   counts `--print`, `--no-input` and `CI=1` as headless. So bare
   `texra config` on a `TERM=dumb` terminal exits 2 instead of showing the
   configuration, and `texra config edit --print` (or under `CI=1`) opens
   the Ink view. Proposal: route and refuse by `interactiveTerminalFailure`,
   in its own commit with a regression test; the test needs a way to set
   the ambient TTY state, which `readCliAmbientState` caches per process.
   Risk: low, but it changes an exit code and when a TUI opens.
   The [second governance round](../../../../docs/architecture/2026-11-29-governance-round-2.md)
   addresses explicit scripting flags on a real terminal. The defaults for
   CI and dumb terminals still need a decision.
2. **Which commands are interactive is a list of names.**
   `INTERACTIVE_COMMAND_NAMES` (`packages/cli/src/commands/_helpers/cliCommand.ts`)
   names `chat` and `setup` for the headless-flag refusal, while both of
   them and `resume` also call `interactiveTerminalRejection` with their
   own wording, and `config edit` tests the terminal itself. A command could declare its terminal requirement
   once on its `cliCommand` options and the launch refuse both. Moving the
   terminal check ahead of `chat`'s `--model` check changes which error a
   line with both problems prints, and `config edit` would start refusing
   `--print`; both are user-visible. Risk: medium.
3. **The task-id argument's help text is spelled two ways.** `texra history
   show|delete` say "Task ID from `texra history list`", `texra resume`
   says "Task id from `texra history list`". One `Argument` beside
   `requireTaskId` would hold it; the help text changes.

Checked and left:

- `cliErrorMessage` (`packages/cli/src/runtime/platform/logSinks.ts`) is
  still an alias of `toErrorMessage`; inlining it raises
  `npm run check:fact-spread` (the 2026-11-20 host-copy note's reason).
- `getStdoutColumns` / `getStderrColumns` look like pass-throughs, but
  `process.stdout` and `process.stderr` are banned outside `logSinks.ts`
  (`STREAMS` in `oxlint.config.mts`).
- `executeCliConfig` (`packages/cli/src/runtime/headless/executeCli.ts`) is
  long, but its phases share the shutdown scope and the launch fiber;
  splitting it is `LOOP-phase-split-long-functions`.
