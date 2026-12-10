# Responsibility audit: what the 2026-12-10 run left open

Date: 2026-12-10
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `3dfce7f`. Two read-only sweeps: the three hosts against each
other, and the harness, app and llm against each other. The open items of
the 2026-12-06 and 2026-12-07 notes, and of the 2026-12-08 and 2026-12-09
notes on the open audit branches, each need a product or security call and
are unchanged.

The problem the landed findings share: a rule has an owner, and other
sites decide it again beside the owner, or skip it.

Landed in the PR that adds this note, one commit each:

- **A workspace text file is read and written one way.** An agent's
  approved edit (`packages/harness/src/tools/approval/approvedWrite.ts`)
  and a person's save
  (`packages/texra/src/controllers/session/projectFileWrite.ts`) each read,
  compared and wrote the file under the same write lane, by different rules:
  the save kept CRLF line endings and replaced the file through a staged
  rename that kept its mode, while the edit wrote LF in place. So an agent's
  edit turned a CRLF file into LF. `readEditorText` and `writeEditorText`
  (`packages/harness/src/utils/files/fsDurability.ts`) are the one read and
  the one write. One regression test.
- **A program named by its argv is found one way.** On Windows only
  `executeCommand` sent an argv through the PATHEXT and `.cmd` shim lookup.
  An MCP server configured as `npx …`, a plugin hook in exec form and
  `machineGit` each spawned directly, and Node refuses a shim without a
  shell. `argvCommand`
  (`packages/harness/src/utils/system/windowsCommandLine.ts`) decides it for
  all four. `runForegroundCommand`'s argv form had no caller and is gone.
- **A count of running nested runs reads as the rollup's.** The terminal's
  status bar said "2 active" and `/status` said "active agents: 2", where
  every other surface says "2 running". The count includes commands and
  scripts, so "agents" was wrong. Both now read `sectionCountLabel` and
  `nestedRollupLabel` (`packages/texra/src/ui/copy/nestedRuns.ts`).

## Open

1. **Three child-process runners.** `executeCommand`
   (`packages/harness/src/utils/system/execUtils.ts`) has no stdin, so
   `runHook` (`packages/harness/src/common/plugins/pluginHooks.ts`) and
   `machineGit` (`packages/harness/src/utils/system/git.ts`) spawn on their
   own. They differ in the grace before SIGKILL (5 s, 2 s, 5 s), the output
   cap (100M characters, 1M, none), and what an over-long output is (a
   failure, a cut, nothing). The hook's "cut, still read" is part of the
   hook protocol. So folding the runners means `executeCommand` takes stdin
   and an over-limit policy, which is a design call.
2. **A stderr tail is kept twice.** `stderrLogging`
   (`packages/harness/src/tools/mcp/mcpServer.ts`, 2048 characters) and
   `connectJsonRpcProcess` (`packages/harness/src/tools/jsonRpc.ts`, which
   the Lean server calls with 4096) each tail stderr, wait for the drain
   and report the tail on exit. The MCP client owns its transport, so
   sharing means a helper over a process handle.
3. **The terminal title decides session activity itself.**
   `packages/cli/src/chat/tui/terminalTitle.ts` counts this terminal's root
   runs and a launch in flight. `sessionActivity`
   (`packages/harness/src/shared/session/sessionView.ts`) counts every run
   in the view. In service mode the terminal's own scope is deliberate, so
   the fix is a scoped form of the owner, not a swap.
4. **A fatal error is headlined three ways.** The extension
   (`packages/extension/src/frontend/system/unhandledRejectionSurface.ts`),
   the desktop (`packages/desktop/src/main/fatalStartupError.ts`) and the
   CLI (`formatCrashReportLine`, `packages/cli/src/runtime/platform/cliContext.ts`)
   share the detail, not the headline. Only the CLI links the issue tracker.
   This is a copy decision.
5. **Plan and key preference status is worded three ways.**
   `packages/cli/src/runtime/models/modelAccessRoute.ts` ("On · sign in
   required"), `packages/cli/src/chat/tui/apiStatus.ts` ("preferred · sign
   in required", and it drops a route that is off and has no key), and
   `packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`.
   This is a copy decision.
6. **`texra plugin list` names a plugin and its contents by hand**
   (`formatPluginList`, `packages/cli/src/commands/plugin.ts`) beside
   `pluginRowName` and `pluginRowSummary`
   (`packages/texra/src/ui/copy/plugins.ts`), which the GUI and `/plugins`
   read. It shows zero counts and other nouns. Scripts may read its text.
7. **A silenced instruction notice still prints in the terminal.**
   `packages/texra/src/controllers/session/windowNotices.ts` checks the
   global `instruction.<key>` flag; the CLI's two handlers
   (`packages/cli/src/runtime/headless/cliPresentationHost.ts`,
   `packages/cli/src/chat/tui/state/subscribeApprovals.ts`) do not. Whether
   the terminal honours a choice made in a window is a product call.
8. **The LaTeX extensions have two homes.** `LATEX_EXTENSIONS`
   (`packages/texra/src/shared/latexFileTypes.ts`) counts `.ltx` and
   `.latex`; the launch form's lists
   (`packages/texra/src/common/files/fileHandlingRules.ts`) name only
   `.tex`. Which list the form offers is a product call.
9. **"The first sentence" is cut two ways.** Code-mode discovery
   (`packages/harness/src/tools/codemode/declarations.ts`) stops at a
   newline; the delegation card
   (`packages/texra/src/ui/copy/delegationApproval.ts`) collapses
   whitespace first. One agent description gets two summaries. The second
   is model-facing.
10. **llm's `toErrorMessage` is shallow** (`packages/llm/src/errors.ts`): an
    OAuth failure shows `fetch failed` without the cause the harness's
    version (`packages/harness/src/utils/errors/errorMessage.ts`) would
    show. llm sits below the harness, so the cause walk would move down.
11. **CRLF on a string is normalized inline** at about seven sites
    (`packages/harness/src/tools/approval/toolEditApproval.ts`,
    `packages/texra/src/controllers/approval/ToolEditApprovalController.ts`,
    `packages/harness/src/tools/gitignore.ts`, …), beside the display rule
    that also takes a lone CR (`packages/texra/src/shared/utils/lineEndings.ts`).
    Each is one `replaceAll`; a shared export is not clearly worth it.
12. **The two agent CLIs end a failed turn on two channels.** Claude Code
    returns `failure` (`packages/texra/src/tools/agentCli/claudeAgent.ts`);
    Codex fails with a `ToolError`
    (`packages/texra/src/tools/agentCli/codex.ts`). A failed Codex turn
    reports no usage, so no spend is lost, but its delivery drops the
    thread id a later call continues with.

## Checked and declined

- **`texra run`'s "N agents" line**
  (`packages/cli/src/runtime/headless/runProgressRenderer.ts`) counts only
  live agent children, since it names the first one. It is a different
  fact from the rollup, not a second spelling.
- **Lean's `lake` spawn** (`packages/texra/src/tools/lean/direct/leanServer.ts`):
  elan installs `lake.exe`, which Node finds without the shim lookup, so it
  keeps `ChildProcess.make` and `argvCommand` stays internal to the harness.
- **`START_TIMEOUT` / `STOP_TIMEOUT`** in the MCP server and the background
  service client (`packages/texra/src/controllers/server/client.ts`): same
  names, different processes and budgets.
