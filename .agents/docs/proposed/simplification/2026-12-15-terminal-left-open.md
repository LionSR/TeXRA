# The terminal UI: open items

Date: 2026-12-15
Status: proposed
Origin: the Tuesday and Friday terminal sweeps (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, the headless `texra run` output, the CLI
flags, help text and exit codes). It covers the runs from 2026-11-27 to
2026-12-17 and replaces the five daily notes of that name, whose text is in
git history. The 2026-12-15 run also listed open decisions about web copy,
the kit and settings rows; each of those is recorded once, in the note of
the audit that found it.

## Open

1. **The proposal card's metadata block keeps its blank row on a compact
   card.** The card's body goes compact (no margins or scroll hints) when
   `ConfirmCard` hands it `compact`, but `METADATA_MARGIN_ROWS`, counted by
   `metadataLinesRows`
   (`packages/cli/src/chat/tui/modals/AgentProposal.tsx`), still spends a
   row there. Dropping it wants an Ink render at the short heights.
   Landed 2026-12-18: a compact card draws neither the block's blank row
   nor the one above its file groups, and counts neither. An Ink render
   at 6, 9 and 14 rows and 40 and 80 columns gives the prompt the two rows
   back and changes nothing on a bordered card. The same render shows the
   compact card still taller than its rows when the metadata alone
   overflows them (entry 1 of `2026-12-18-terminal-left-open.md`).
2. **A text body keeps a row for its scroll hint while the rejection note
   is open.** The hint row hides while the note owns the keys, so a
   scrolling bash or plan body shows one row fewer than fits with the note
   open (never more than fits). Giving the row back needs the body to know
   it scrolls before it counts its lines, a layout change in
   `packages/cli/src/chat/tui/modals/ScrollableModalText.tsx`.
   Decided 2026-12-18, no change: a spacious body with margins already
   reserves two rows, so the row is lost only on a body without margins,
   and giving it back would grow the scroll window by a row the moment
   the note opens and shrink it when the note closes, moving the text
   under the person typing the note. A steady window is worth the row.
3. **Two functions resolve a task id.** `taskNamed`
   (`packages/cli/src/commands/tasks.ts`) reads an id among the service's
   tasks and `resolveTaskId` (`packages/cli/src/runtime/history.ts`) among
   this project's runs. Both read `taskIdsNamed` and `ambiguousTaskId` and
   differ in what an unmatched id is: not found, against "stands as given
   when it reads as an id". Whether the two answers for an unknown id
   should be one is a wording decision.
   Decided 2026-12-17, no change: both already read one matcher
   (`taskFromMatches`), and what is left differs by scope, not wording.
   The service lists every project's tasks, so an unmatched id there is
   not found anywhere; the history store lists one project's, so an
   id-shaped miss stands as given and `taskNotFoundText` names the
   project and `--cwd`, which a service-wide miss cannot say. A full-id
   child run, which no listing carries, is reachable only through the
   second. Merging them would put a project's hint on a service lookup.

4. **The plugin trust card colours its warning by hand.** The native-code
   line in `packages/cli/src/chat/tui/modals/PluginTrustRequest.tsx` is a
   `Text` in the warning colour, where a tone's line is `ToneLine`
   (`packages/cli/src/tui/ui/ToneLine.tsx`) and the web card draws the same
   words as a warning mark. The card counts one row for the line and
   `ToneLine` wraps, so it needs a truncating form first; the swap adds the
   `⚠` mark.
   Landed 2026-12-18: `ToneLine` takes Ink's `wrap`, and the card draws
   the line as a truncating `ToneLine`, so it keeps its one row and gains
   the mark.
5. **The script popup's group heading carries the status bar's mark.**
   `packages/cli/src/chat/tui/panes/ScriptStagePopup.tsx` puts
   `STATUS_DIAMOND` in the label it hands `SelectGroupHeading`; the agent
   list's headings go through the same component with none
   (`packages/cli/src/chat/tui/panes/SubagentList.tsx`). Either the heading
   owns a mark or the popup drops it.
   Decided 2026-12-17, no change: the diamond is how a script's section
   reads in the terminal, in the popup and in the headless output
   (`packages/cli/src/runtime/headless/scriptPlainOutput.ts`), which
   prints the same `◆ <section>` line and must not change. The agent
   list's headings are run sections, a different heading, so neither the
   component nor the popup needs to change.
6. **A task open elsewhere is said two ways.** "View only · open in another
   window or terminal" (`packages/cli/src/chat/tui/forms/TasksForm.tsx`)
   and "This task is open in another TeXRA window or terminal. Close it
   there to continue here."
   (`packages/texra/src/ui/progress/components/RunConversation.ts`). Both
   read `controlledElsewhere`; no copy module owns the sentence.
   Landed 2026-12-17: `TASK_OPEN_ELSEWHERE` (`copy/nestedRuns.ts`) is the
   clause both read; the terminal's row now names TeXRA as the web line
   does.

## Checked and left

- **The terminal title's spinner frames** (`TITLE_FRAMES`,
  `packages/cli/src/chat/tui/terminalTitle.ts`) sit beside the kit's
  `LOADING_FRAMES`: the file says why the title spins braille dots, and it
  has one reader.
- **The masked-input bullet** (`maskDisplayValue`) is the same character as
  `LIST_BULLET` in a different role, a secret's mask; one reader.
- **The slash palette's hand-drawn rows**
  (`packages/cli/src/chat/tui/commands/SlashPalette.tsx`) beside `Select`:
  Tab completes and Enter runs, the palette yields the arrows to the
  input's history when it has one match, and it keeps both overflow markers
  visible mid-list. `Select` has none of these.
- **One helper for "clip the text, keep its suffix"**
  (`userQuestionFreeTextSuggestionLine` in
  `packages/cli/src/chat/tui/modals/UserQuestion.tsx`,
  `compactHiddenLineText` in
  `packages/cli/src/chat/tui/render/scrollBounds.ts`): two sites that
  differ in what an empty prefix and a too-narrow row print.
- **The question card's "Question" title when a question has no header**:
  the web card shows no chip there, a presentation choice per host.
- **The headless status line's `2 agents: drafter +1`**
  (`formatActiveChildren`,
  `packages/cli/src/runtime/headless/runProgressRenderer.ts`) beside the
  status bar's `2 agents · 1 active`: the line names the agent working, the
  bar counts; they state different facts.
- **`texra tasks list` and `texra history list` rows** (padded columns
  against tab-separated fields): each is a documented output a script may
  read.
- **`texra models show|enable|disable` each describe their `id`** in their
  own words: each names the list its ids come from, which differ.
- **`texra install-github-action` prints text whatever `--output-format`
  says**: a guided workflow with no result record; a JSON shape for it
  would be a new contract.
- **`configureAnsi`**
  (`packages/cli/src/chat/tui/render/ansiMarkdown.ts`): a deep module whose
  split risks the golden frames for no element saved.
- **`fullTranscriptEntryLayout` read by
  `packages/cli/src/runtime/headless/taskAttach.ts`**: `texra tasks attach`
  prints scrollback exactly as the chat does, so reading the chat's layout
  is the point.
- **The `fileList` tool-card section** in
  `packages/cli/src/chat/tui/panes/toolRenderers.tsx` is live (the Codex
  card emits it).
