# Duplicated logic and hand-written natives: open items

Date: 2026-12-15
Status: proposed

Origin: the scheduled audit for duplicated logic and for hand-written
versions of what the standard library, Effect, Node or the test runner
provide, which ran on most days from 2026-11-21 to 2026-12-15. Its declined
candidates are in `.agents/docs/refuted-candidates.json`.

## Open

### Needs a run or a check, no decision

2. **`TuiApprovalRetry.vitest.ts` captures stderr inside one test**
   (`src/test-kernel/cli/TuiApprovalRetry.vitest.ts`), with its own
   `spyOnStreamWrite` call. `useCapturedStdio`
   (`src/test-kernel/cli/fixtures/streamWriteSpy.ts`) would capture for
   every test of a suite that mounts Ink, so the swap wants the TUI's own
   check.

### Needs a decision: model access and subscriptions

7. **`claude_code` declares no call card, icon or terminal output**
   (`packages/texra/src/tools/agentCli/claudeAgentPlugin.ts`), where `codex`
   and `antigravity` declare all three and share `agentCliCallCard`
   (`packages/texra/src/tools/agentCli/agentCliShared.ts`). If that is an
   omission, `agentCliTool` can own the card for all three. It changes how a
   Claude Code call renders, so it is the owner's call.

### Needs a decision: hosts and the app

15. **xterm's font size is read two ways.** The desktop terminal pane
    (`packages/desktop/src/renderer/terminalPane.ts`) reads the body's
    computed size, fallback 14; the progress view's terminal output
    (`packages/texra/src/ui/progress/components/TerminalOutput.ts`) reads
    `--wa-editor-font-size`, fallback 12. Both take the font family from
    `resolveXtermTheme` (`packages/texra/src/ui/wa/xtermTheme.ts`); the size
    could join it once one source is chosen.
