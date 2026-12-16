# The terminal UI: open items

Date: 2026-12-15
Status: proposed
Origin: the Tuesday and Friday terminal sweeps (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, the headless `texra run` output, the CLI
flags, help text and exit codes). It covers the runs from 2026-11-27 to
2026-12-15 and replaces the five daily notes of that name, whose text is in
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
2. **A text body keeps a row for its scroll hint while the rejection note
   is open.** The hint row hides while the note owns the keys, so a
   scrolling bash or plan body shows one row fewer than fits with the note
   open (never more than fits). Giving the row back needs the body to know
   it scrolls before it counts its lines, a layout change in
   `packages/cli/src/chat/tui/modals/ScrollableModalText.tsx`.
3. **Two functions resolve a task id.** `taskNamed`
   (`packages/cli/src/commands/tasks.ts`) reads an id among the service's
   tasks and `resolveTaskId` (`packages/cli/src/runtime/history.ts`) among
   this project's runs. Both read `taskIdsNamed` and `ambiguousTaskId` and
   differ in what an unmatched id is: not found, against "stands as given
   when it reads as an id". Whether the two answers for an unknown id
   should be one is a wording decision.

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
