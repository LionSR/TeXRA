# A renderer that repairs its data: open items

Date: 2026-12-13
Status: proposed
Origin: the scheduled UI and CLI sweep for render-time repairs (a clock
read, a synthetic id, a dedup, a DOM existence check, a fallback over a
field the owner should fill, or string cleanup inside a view), run of
2026-12-13 over the web kit and progress view, the desktop renderer, the
trace viewer, the Ink transcript and the headless progress line. This note
keeps what that run left open; the rest of its text is in git history.

## Open

1. **The missing-tool banner removes duplicate uses itself.**
   `packages/texra/src/ui/progress/components/DependencyBanner.ts` builds
   `[...new Set(tools.map((tool) => tool.usedFor))]` over the host's
   missing tools. Two entries can share a use: `DEPENDENCY_USE`
   (`packages/texra/src/shared/constants/latexToolchain.ts`) gives
   Ghostscript and the image tools the same "turn PDF figures into images",
   and `missingDependencyTools` reports a missing Ghostscript apart from
   the gm/magick choice, so the Set is what keeps the sentence from
   repeating. The fix is to merge at the writer (one entry per use) and
   drop the Set.
   Held on 2026-12-19: one entry per use changes `MissingToolSchema`
   (`packages/texra/src/shared/session/hostSnapshot.ts`, in PR #15719),
   since Ghostscript is needed with an image tool, not instead of one, and
   a use would then hold several "or" groups.

## Checked and left

- **Index-suffixed button ids in keyed lists** (`FileSelectGroup.ts`,
  `LaunchAttachments.ts`, `ContextManagement.ts` under
  `packages/texra/src/ui/progress/components/`): the rows are keyed by path
  or label and still suffix each button's tooltip id with the row's index.
  Lit rebinds the id on every render, so no tooltip points at the wrong
  row; paths carry characters an id selector would need escaped, so this
  stays unless a tooltip is seen to jump.
- **Clock reads**: `TickerController`, `useLiveNowMs`, the terminal title's
  shared tick and the headless line's `nowMs` are the tickers the rule asks
  for; a local notice's `timestamp: Date.now()` is the row's own creation
  time, written once by its producer.
- **Index keys in Ink**: the tool row's display lines, the scrollable
  modal text, the proposal and question cards, the forms, the key hints
  and the status bar segments key positional lists of laid-out lines that
  have no identity of their own.
- **The run list's filter and sort**
  (`packages/texra/src/ui/progress/components/RunTabs.ts`) apply the
  person's search, the active-only toggle and the needs-you order: view
  state, not a data repair.
- **The background task row's "say it once"** (`BackgroundTasksPanel.ts`)
  compares a child's latest line with its label; `latestLine` has this one
  reader, so the decision is the row's.
- **The desktop's `isConnected` checks** (`dockControls.ts`,
  `settingsDialog.ts`, `workbenchController.ts` under
  `packages/desktop/src/renderer/`) mount elements lazily or follow
  Monaco's own DOM; none stands in for a fact a data owner holds.
- **The desktop log's parse** (`packages/desktop/src/renderer/logsPane.ts`)
  decodes a file at its boundary and keeps an unparsable line as a partial
  row; its content-hash ids are the stable keys the rule asks for.
- **The terminal's notice join** (`conversationRows`) merges two inputs
  that share the transcript seq; it is the one join both conversation
  panes read.
