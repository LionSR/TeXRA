# Responsibility audit: what the 2026-12-11 run left open

Date: 2026-12-11
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `cb292f5`. Two read-only sweeps: the hosts against each other
and the app, and the harness, app tools and llm against each other. The
open items of `2026-12-10-responsibility-audit-left-open.md` are unchanged:
each needs a design, copy or product call.

The problem the landed findings share: a rule has an owner, and a second
site decides it again with a different answer for the same input.

Landed in the PR that adds this note, one commit each:

- **A Claude Code turn's input.** The usage shape counts cache reads and
  writes inside `inputTokens` (the Anthropic codec and the Codex turn do).
  `claudeUsageStats` (`packages/texra/src/tools/agentCli/claudeAgent.ts`)
  passed the SDK's uncached count alone.
- **A plugin server's composed name.** `ServerNameSchema` forbids the `__`
  separator; `pluginServerName` composed `plugin_<plugin>__db` from a
  server named `_db`, whose tools then named a server that does not exist.
  The plugin manifest's reader skips such a server with a warning.
- **The PATH a plugin server's command is found on.** The spawn
  (`packages/harness/src/tools/mcp/mcpServer.ts`) ran it on the entry's own
  PATH when it named one; the trust digest
  (`packages/harness/src/common/plugins/pluginDigest.ts`) looked it up on
  the process PATH. `serverOwnPath`
  (`packages/harness/src/common/plugins/mcpServers.ts`) is read by both.
- **The lines of captured output.** The output view counts a bare CR as a
  line break; the background delivery's 20-line preview split on LF alone.
  `outputLines` (`packages/harness/src/tools/bashDelivery.ts`) is the rule.
- **A plugin agent's name.** The frontmatter `name` was checked, the
  file-name fallback was not.
- **A commented-out `\label`.** The label search tested for `%` with its
  own pattern and took the `%` in a `\url` argument for a comment.
  `isInLatexComment` (`packages/texra/src/latex/latexParsingUtils.ts`) asks
  the pattern `stripLatexComments` removes by.
- **The terminal's key forms** read the catalog's provider name and the
  default region's key page; they read `providerKeyRows` and
  `getProviderKeyUrl` as the other hosts' key lists do.
- **`texra skills`** prints a description through `safeTerminalText`, as
  `texra tasks list` prints a title. `texra history` printed its titles as
  stored too; #15453 (the same morning's package scan) strips those.
- **The exit hint's cost line** follows `isEmptyUsage` alone, as `/status`,
  the progress view and the status pill do.
- **`/status`** names the model with `modelSelectionLabel`, so a mode shows.

## Open

1. **The trace viewer names the app's retired fact kinds by hand.**
   `packages/trace-viewer/src/traceDataSchema.ts` passes
   `THEORY_RETIRED_FACT_KINDS` to `readTraceFacts`; a store reads every
   plugin's `retiredFactKinds` (`packages/texra/src/tools/registry.ts`).
   They agree while theory is the one plugin that retires a kind. The fix
   is one app-level list the registry exports; the viewer's bundle would
   then import the registry, which needs a look at what that pulls in.
2. **A log entry's level is mapped to an Effect severity in three tables**:
   `ENTRY_LEVEL` (`packages/harness/src/logger/logSink.ts`), its inverse in
   `packages/cli/src/runtime/platform/logSinks.ts`, and the row level in
   `packages/desktop/src/renderer/logsPane.ts`. They agree today; sharing
   means one more export on a public entry.
3. **The `/resume` form shows a run's title as stored**
   (`packages/cli/src/chat/tui/forms/ResumeListForm.tsx`). Ink drops OSC
   sequences in rendered text, so this was left; whether every Ink label
   of model-written text goes through `safeTerminalText` is one sweep.
4. **`/status` says the effort twice** when a selection names one: in the
   `model:` line and the `reasoning:` line beside it. Which line stays is
   a copy decision.

## Checked and declined

- **A user's own MCP server named `_db`**: `mcp___db__tool` splits at the
  right `__`, so `ServerNameSchema` keeps allowing a leading `_`; only the
  plugin's composed name was wrong.
- **Two `~` expansions** (`installedPlugins.ts`, `agentHistoryProjects.ts`):
  the open branch of #15425 already gives them one owner (`expandHome`).
