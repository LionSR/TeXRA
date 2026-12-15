# A renderer that repairs its data: what the 2026-12-13 sweep left open

Date: 2026-12-13
Status: proposed

Origin: the scheduled UI and CLI sweep for render-time repairs (AGENTS.md
"UI anti-patterns"): a clock read, a synthetic id, a dedup, a DOM existence
check, a fallback over a field the owner should fill, or string cleanup
inside a view. It covered the web kit and progress view
(`packages/texra/src/ui/`), the desktop renderer, the trace viewer, the Ink
transcript and panes (`packages/cli/src/chat/tui/`, `packages/cli/src/tui/`)
and the headless progress line (`packages/cli/src/runtime/headless/`).

The PR that adds this note:

- makes a desktop workbench tab a union by kind
  (`packages/desktop/src/shared/desktopShellState.ts`): an editor tab always
  names its path and a PDF tab its URL and build, so the editor pane's three
  `if (tab.target)` guards and the PDF pane's `tab.target ?? ''` are gone,
  and each pane is typed for its own kind's tabs (`PaneTable` in
  `packages/desktop/src/renderer/workbenchController.ts`). A saved layout
  holding a targetless editor tab or a PDF tab without a build fails its
  decode and resets, with the warning the reset already logs;
- hands the composer's queued list the run's `queuedFollowUps` records and
  keys its rows and tooltips by `followUpId`
  (`packages/texra/src/ui/progress/components/QueuedFollowUps.ts`), where it
  stripped them to text and built ids from the index, so a focused row and
  its tooltip were rebound to the next message when the first one was taken;
- drops a branch in a script stage's call row that its own early return
  rules out (`packages/texra/src/ui/progress/components/ScriptStage.ts`).

Both repairs were written while PR #15485 had the editor pane and the
composer open, and landed here on top of it once it merged (2026-12-13).

## Open

1. **A failed tool call with no error text reads differently per host.**
   The terminal prints `(error)` for a danger-toned row whose model carries
   no `errorPreview` (`toolErrorLines`,
   `packages/cli/src/chat/tui/panes/toolRenderers.tsx`); the web row shows
   only its tone. Whether the row model (`toolRowModel.ts` in
   `packages/harness/src/shared/transcript/`) states a marker for both, or
   the terminal drops it, is a wording call.
   Landed 2026-12-15: the terminal says the status word,
   `TOOL_STATUS.failed.word` ("Failed"), where it wrote `(error)`, as an
   interrupted call's row says `Interrupted`; the web row keeps its error
   icon, which names the state without the colour.
2. **A PDF tab's URL is checked when it arrives but not when it is
   restored.** `DesktopShowPdfMessageSchema` refuses anything but a `file:`
   URL of a PDF (`packages/desktop/src/shared/desktopPdfMessages.ts`); the
   stored tab takes any string, so the PDF pane reads
   `filePathOfFileUrl(...) ?? ''` for a damaged one (over a target the tab
   now always has). Reading the same
   schema in the tab would reset a project's whole layout over one bad tab,
   which is the reset's rule today for any bad field; whether one tab should
   cost the layout is the call.
   Landed 2026-12-15: it does, by the reset's rule for any bad field. The
   stored tab's `target` is `PdfUrlSchema`, the schema a
   `desktop:showPdf` message is read with, so a restored frame loads only
   what a posted one may; the pane's `?? ''` stays for a URL whose
   percent-escapes do not decode.
3. **The missing-tool banner removes duplicate uses itself.**
   `DependencyBanner.ts` (`packages/texra/src/ui/progress/components/`)
   builds `[...new Set(tools.map((tool) => tool.usedFor))]` over the host's
   `missingTools`. Whether two missing tools can name the same use, and so
   whether the list's owner should merge them, needs the host snapshot's
   writer read with it.
   Landed 2026-12-15: read with its writer, `missingDependencyTools`
   (`packages/texra/src/latex/latexToolchain.ts`) reports one entry per
   requirement (latexindent, Perl, the image tools as one choice), each
   with its own `DEPENDENCY_USE`, so no two share a use; the banner lists
   the uses as given and the `Set` is gone.
4. **Index-suffixed button ids in keyed lists.** `FileSelectGroup.ts`,
   `LaunchAttachments.ts` and `ContextManagement.ts` key their rows by path
   or label through `repeat` and still suffix each button's tooltip id with
   the row's index. Lit rebinds the id on every render, so no tooltip points
   at the wrong row; the key the row already has would only make the id
   stable across a reorder. Paths carry characters an id selector would need
   escaped, so this stays as is unless a tooltip is seen to jump.
5. **`AgentRunListingEntrySchema.timestamp`'s round trip through an ISO
   string**, named by the 2026-12-12 sweep, is still open: it changes a
   public schema.

## Checked and declined

- **Clock reads.** `TickerController` (`packages/texra/src/ui/litControllers/`),
  `useLiveNowMs` (`packages/cli/src/tui/`), the terminal title's shared tick
  and the headless line's `nowMs` are the tickers the rule asks for; a local
  notice's `timestamp: Date.now()` (`packages/cli/src/chat/tui/state/transcript.ts`)
  is the row's own creation time, written once by its producer.
- **Index keys in Ink.** The tool row's display lines, the scrollable modal
  text, the proposal and question cards, the plugin and task forms, the key
  hints and the status bar segments key positional lists of laid-out lines
  that have no identity of their own.
- **The run list's filter and sort** (`RunTabs.ts`) apply the person's
  search, the active-only toggle and the needs-you order: view state, not a
  data repair.
- **The background task row's "say it once"** (`BackgroundTasksPanel.ts`)
  compares a child's latest line with its label. `latestLine` has this one
  reader, so the decision is the row's.
- **The desktop's `isConnected` checks** (`dockControls.ts`,
  `settingsDialog.ts`, `workbenchController.ts`,
  `monacoCommandDescriptions.ts`) mount elements lazily or follow Monaco's
  own DOM; none stands in for a fact a data owner holds.
- **The desktop log's parse** (`logsPane.ts`) decodes a file at its
  boundary and keeps an unparsable line as a partial row; its content-hash
  ids are the stable keys the rule asks for.
- **The terminal's notice join** (`conversationRows`,
  `packages/cli/src/chat/tui/state/transcript.ts`) merges two inputs that
  share the transcript seq; it is the one join both conversation panes read.
- **Monday's theme (web UI beside the kit).** Every open entry of the
  `*kit-bypasses*`, `*ui-sweep*`, `*ui-owners*` and `*hover-hints*` notes
  still needs a design or wording call, a real window or a real terminal
  (the attached-task row budget, entry 7 of the 2026-12-12 note); the diff
  view's sizing (entry 5 there) is in a file an open PR changes.
