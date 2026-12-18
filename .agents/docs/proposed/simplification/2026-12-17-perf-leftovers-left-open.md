# What the perf wave left behind: open items

Date: 2026-12-17
Status: proposed

Origin: the scheduled code-debt sweep over the roughly seventy `perf:`
pull requests merged on 2026-12-15 and 2026-12-16. Three read-only scans
covered `packages/llm`, the harness's `model/`, `tools/`, `utils/`,
`common/` and `platform/`, the app outside `ui/`, the desktop main process
and the extension host. The pull request that carries this note lands the
items that preserve behavior; the ones below need a decision or sit in code
the owner is changing.

## Open

1. **Antigravity installs through `curl | bash` on Windows.**
   `packages/texra/src/tools/agentCli/antigravityPlugin.ts` passes one
   install command to the install button and to the "not found" status on
   every platform. Codex and Claude Code go through `InstallCommands` and
   `preferredInstallCommand`
   (`packages/texra/src/tools/agentCli/availabilityProbes.ts`), which pick
   the Windows command there. The binary search already looks for an
   `.exe`, and the plugin's guide shows a Windows command, so
   `toolTerminalCommand`
   (`packages/texra/src/controllers/settingsView/ToolDashboardData.ts`)
   sends a bash pipeline to a Windows terminal. The fix declares
   Antigravity's commands as `InstallCommands`, with `brew` optional. It
   changes what the button runs on Windows, so it wants its own pull
   request and a check on a Windows machine.
2. **The order projects are bound to a window is written twice.**
   `observe` in `packages/desktop/src/main/desktopProjects.ts` binds the
   fallback project, then each open project, then shows; the window's
   `resetForNewDocument` (`packages/desktop/src/main/desktopWindow.ts`)
   repeats that sequence by hand. One registry method that replays the
   current projects to an observer would hold the order once. The owner is
   changing both files, so this waits until that work lands.
3. **A command's own output ceiling never reaches its message.**
   `CommandOutput.maxChars` (`packages/harness/src/utils/system/execUtils.ts`)
   sets a ceiling per call, but the `LimitExceeded` text always names the
   shared default. Only the default can trip today: `bash` passes
   `Infinity`, and `grep` streams with the default; the message should read
   the ceiling the call set once a caller sets a finite one.
   Landed 2026-12-18 (the `LimitExceeded` end carries the call's `limit`,
   which the command, `grep` and `git` messages read; the default is
   file-local).
4. **Two comments disagree on whether a tool definition can change.**
   `packages/harness/src/tools/catalogEntries.ts` says only the immutable
   definition owns its memoized values;
   `packages/harness/src/tools/codemode/discovery.ts` and
   `packages/harness/src/tools/codemode/declarations.ts` check the text again
   because "a registration can supply new wording". No in-place change of a
   definition was found, so the second check seems to guard only the same
   definition under another plugin. Settle which is true and make the three
   say the same.
   Landed 2026-12-18 (a definition is read once, at registration; search
   reuses a tool's counts while its plugin is the same and no longer
   rebuilds the text to compare it; the three comments say so).

## Checked and left

- `waitingCount` in `packages/extension/src/progressView/ProgressViewProvider.ts`
  has two readers (the first badge and the badge stream), so it names one
  fact read twice and stays.
- `conversationOf` in `packages/harness/src/tools/codemode/SelfTool.ts` is
  also read by `packages/harness/src/tools/WakeTool.ts`; inlining it would
  write the rule twice.
- Computing the LaTeX Workshop `outDir` once in `openBuilt`
  (`packages/extension/src/frontend/latex/openBuild.ts`) adds lines and can
  change the path's spelling on Windows; not worth it.
