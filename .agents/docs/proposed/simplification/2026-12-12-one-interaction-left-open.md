# One fact worded or decided by two implementations: open items

Date: 2026-12-12
Status: proposed
Origin: the scheduled UI and CLI sweep for one fact worded, formatted or
decided by two implementations across the web views
(`packages/texra/src/ui`, `packages/desktop/src/renderer`,
`packages/trace-viewer`) and the terminal (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, the headless output). It covers the runs of
2026-12-02, 2026-12-09 and 2026-12-12 and replaces the three daily notes of
that name, whose text is in git history.

## Open

Each item changes what a surface says or does, so each needs its decision
first.

1. **The CLI's history entry carries a run's time as a string its reader
   parses back.** `packages/cli/src/runtime/history.ts` writes the run's
   `launchedAt` as an ISO string into `CliHistoryEntry.timestamp`, and
   `/resume` (`packages/cli/src/chat/tui/forms/ResumeListForm.tsx`) parses
   it again and shows the raw string when it does not parse. Carrying the
   number changes what `texra history list --output-format json` prints,
   so it is an output-format decision first.
   Left on 2026-12-19: the sweep may not change that JSON.
2. **The terminal's status bar counts requests in its own nouns.** It
   reads "2 approvals", "1 question" or "3 requests"
   (`approvalQueueStatusKind`,
   `packages/cli/src/chat/tui/panes/statusBarDisplay.ts`), where the web
   rail and a script's stage count what waits on the person as "1 waiting
   on you" (`sectionCountLabel`, `packages/texra/src/ui/copy/runStatus.ts`).
   The bar counts requests and the rail counts runs, so taking the rail's
   words changes what the bar counts.
   Decided 2026-12-18, no change: "1 waiting on you" on the bar would
   count requests where the rail's same words count runs, so one phrase
   would carry two counts; the bar's nouns say which kind waits, which
   the rail does not.
3. **Two predicates say whether a turn is collapsed.**
   `packages/texra/src/ui/progress/components/StageList.ts` collapses a
   turn by `position === 'running'` beside the same file's `isWorking`.
   They differ for an interrupted run (the open turn stays open) and for a
   run another process holds (`isWorking` is false there, so it would
   collapse a turn still being worked). Which one the transcript's open
   turn follows is a behaviour decision.
   Landed by #15711: the layout reads `isWorking` alone.
4. **What a LaTeX tool is for is worded in three tables.** The settings
   view's dependency cards (`DEPENDENCIES` in
   `packages/texra/src/ui/settings/tabs/LaTeXTab.ts`), `texra doctor`'s
   rows (`health.purpose` in
   `packages/texra/src/shared/constants/latexToolchain.ts`) and the
   dependency banner (`DEPENDENCY_USE`, same file) each describe the same
   tools in their own sentences. The cards describe a dependency (the
   compiler covers `pdflatex` and `latexmk`), the doctor a tool and the
   banner a requirement, so one description per entry of
   `LATEX_DEPENDENCIES` changes what at least two surfaces say and needs
   the unit decided first.
   Checked 2026-12-19, still open: the unit is still undecided.

## Checked and left

- **The run row's 30-second tick**: the row says "now" under a minute
  (`relativeTimestamp`,
  `packages/texra/src/ui/progress/formatters/timestampUtils.ts`), so the
  tick only lets a minute count lag by half a minute; a faster tick for
  every row costs more than it says.
- **`/status` prints "queued messages: 2"**
  (`packages/cli/src/chat/tui/sessionStatus.ts`) where the run row, the
  exit warning and the bar read `queuedMessagesCount`: the command is a
  `key: value` list.
- **Durations, times, counts, costs and model names**: a scan of the web
  views, the terminal and the headless line found one formatter per role
  (`packages/texra/src/ui/copy/format.ts` and the model labels); none is
  written by hand. The terminal bar's task total is a compact chip that
  says nothing of the plan.
- **A success mark with its label** (`status-mark tone-success` in
  `WelcomePage.ts` and `PluginCard.ts`): two sites, and the icon-only marks
  beside them take different options.
- **The API key list's "Checking status" / "Status unavailable"**
  (`packages/cli/src/chat/tui/forms/ProviderApiKeyForm.tsx`) beside
  `resourceStatusSummary`: a row's status can be missing from loaded data,
  which the shared summary reads as loaded.
- **The trace viewer's scrubber prints a `run.position` row's raw `at`**
  (`packages/trace-viewer/src/main.ts`): these are loop points, not run
  statuses, so the run status table has no word for them, and a page for
  developers reading a trace may want the literal.
