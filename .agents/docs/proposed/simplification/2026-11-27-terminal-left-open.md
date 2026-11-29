# The terminal after the pipeline, Block and conversation-first changes: what is left open

Date: 2026-11-27
Status: proposed
Origin: the Friday terminal sweep, on `main` at `3bc72f1`, after #15229,
#15250 and #15253. The open PRs #15216, #15230, #15242, #15245 and #15247
hold `App.tsx`, `runChatTui.tsx`, `registerBuiltins.tsx`,
`statusBarDisplay.ts`, `StatusBar.tsx`, `sessionStatus.ts`,
`chatSessionController.ts`, `UserQuestion.tsx`, `ScriptStagePopup.tsx` and
`packages/cli/scripts/tui-harness.tsx`, so what follows waits on them.

The PR that adds this note fixes the seven `validate-tui` scenarios that
failed on `main` (the approval picker's Block row, the GitHub token row,
the plugin list's order), folds `ConfigForm` into its one caller, removes a
glyph and an export the document task details left, and derives the
`/approval` usage line and `--approval-policy` help from the policy list.

## Held by open PRs

1. **Closed.** The design harness prints the chat's own `APPROVAL_USAGE`
   (`commands/handlers/approvalCommand.ts`) and its confirmation line.
2. **Closed.** A stale comment on the status bar's policy input.
   `StatusBarChrome.approvalPolicy`
   (`packages/cli/src/chat/tui/panes/statusBarDisplay.ts`) says "a
   non-default policy earns a segment"; since Block went, the policy only
   reaches the exit hint's resume command. The comment now says so.
3. **Closed.** The status bar as a declarative table (item 6 of
   `2026-11-24-duplication-and-complexity-scan.md`): one list of segments,
   each naming its row in `STATUS_BAR_SLOTS`.
4. **Closed.** The resume command is formatted in the TUI (the 2026-11-26
   layer note). `formatResumeCommand` already lives in
   `runtime/resumeCommand.ts`, which the headless hint and `texra resume`
   read, so `runtime/` has no upward import left. What stays in
   `chat/tui/state/resumeHint.ts` is the chat's own exit hint, with one
   reader beside it; on 2026-11-29 its `collectResumeUsage`, which checked
   for empty usage a second time, was deleted for a direct read of the root
   run's `treeUsage`.
5. **Closed.** The project's policy line and the chat's are
   `APPROVAL_POLICY_LINE` (`packages/texra/src/ui/copy/approvalPolicy.ts`);
   the extension's status-bar tooltip now says "Project approval policy:"
   as the terminal does.

On 2026-11-29, after #15275 merged, items 2 to 4 closed.

## Checked and left

- `configureAnsi` (item 5 of the 2026-11-24 note): still a deep module whose
  split risks the golden frames for no element saved; the 2026-11-25 scan
  reached the same verdict.
- `fullTranscriptEntryLayout` read by
  `packages/cli/src/runtime/headless/taskAttach.ts`: `texra tasks attach`
  prints scrollback exactly as the chat does, so reading the chat's layout
  is the point, not an upward leak.
- The `fileList` tool-card section in
  `packages/cli/src/chat/tui/panes/toolRenderers.tsx` is live (the Codex
  card emits it); only the transcript row of that name was deleted.
