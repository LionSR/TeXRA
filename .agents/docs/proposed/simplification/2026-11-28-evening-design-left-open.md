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

2. **The `workspace/` retry in `/executions/{id}/workspace-files/{path}`**
   (`readWorkspaceFile`, `packages/harness/src/tools/ExecutionsTool.ts`)
   accepts the form the CLI's history detail prints
   (`packages/cli/src/runtime/history.ts`), which the model never reads
   from the tool's own listing. It is a second spelling of one path for a
   surface the model does not see; deleting it refuses a path a person
   copied from `texra history show`. Left for the owner.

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
   copy is read back only by `rereadPlugin` (`pluginTrust.ts`) as the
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
