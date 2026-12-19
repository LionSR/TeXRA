# One interaction, one implementation: what the 2026-12-19 sweep left

Date: 2026-12-19
Status: proposed
Origin: the Saturday UI and CLI sweep (`packages/texra/src/ui`, the
desktop renderer, the trace viewer, the Ink terminal and the headless
output) for a sentence, label or prompt worded outside `@ui/copy`, one
interaction built twice, and a status tone or glyph decided outside its
table. It first decided the open entries of the 2026-12-12, 2026-12-13,
2026-12-15, 2026-12-17 and 2026-12-18 notes; each says how in its own
note. It then read the UI merged since 2026-12-17 (#15707, #15709 to
#15711, #15714, #15716, #15720, #15722) and scanned the hosts for one
string typed in two files. This note keeps only what still needs the
owner.

## Open

1. **A compact proposal card can be taller than its rows** (entry 1 of
   `2026-12-18-terminal-left-open.md`). The block in
   `packages/cli/src/chat/tui/modals/AgentProposal.tsx` is counted and
   never bounded, and its longest line is
   `DELEGATION_APPROVAL_COPY.cliExplanation`. Dropping that line on a
   compact card is not free: the compact title row
   (`confirmCardCompactHintLayout`,
   `packages/cli/src/chat/tui/modals/ConfirmCardState.ts`) drops key hints
   that do not fit beside the title, so at narrow widths the explanation
   is the only place `a` is stated. A rule needs two decisions: which
   lines a short card keeps (a script's call list is unbounded), and
   whether the card then says how many it hid. No frame test pins the
   card, so it wants an Ink render at 6 to 9 rows and 40 and 80 columns.
2. **The project menu's "New task" differs from the catalog's "New
   Task"** (`packages/desktop/src/renderer/desktopShell.ts`), the name the
   rail's button beside it reads. Reading the catalog changes the item's
   text, which `packages/desktop/tests/e2e/sessionLifecycle.spec.ts`
   pins; PR #15719 holds that file.
3. **A stderr diagnostic still has three shapes** (entry 12 of
   `2026-12-18-ui-left-open.md`). The six `[warn] [cli.x] message` writes
   (`packages/cli/src/runtime/platform/initPlatform.ts`, `logSinks.ts`,
   `packages/cli/src/runtime/headless/executeCli.ts`,
   `packages/cli/src/chat/tui/sessionExitController.ts` twice,
   `packages/cli/src/chat/tui/panes/StatusBar.tsx`) could share one
   formatter without a byte changing, but that only hides the question of
   which shape the sink's `[channel] message` and the presentation
   host's `LEVEL message` should take, an output decision.
4. **The request cards' compact heights are three constants**
   (entry 9 of `2026-12-18-ui-left-open.md`). The wrong comment is fixed;
   whether the question card should turn at nine like the others
   changes that card at exactly ten rows.
5. **A missing tool's use is still merged in the banner** (entry 1 of
   `2026-12-13-render-repairs-left-open.md`). The writer cannot give one
   entry per use with today's `MissingToolSchema`: Ghostscript is needed
   with an image tool, not instead of one, so a use holds several "or"
   groups. The schema (`packages/texra/src/shared/session/hostSnapshot.ts`)
   is in PR #15719.

## Checked and left

- **"Loading models…" in the web picker and two terminal forms**, and
  "Loading skills…" in two terminal forms: a form's loading label is said
  by the form (`2026-12-15-ui-kit-bypasses-left-open.md`, checked and
  left), and the web picker's site, `ModelPicker.ts`, is in PR #15719.
- **"Find my projects" on the welcome page and in the project finder**:
  the welcome row sends the person to Settings, the finder's button
  scans; the same words name two actions that lead to one place.
- **The settings key list's heading "API keys" beside the nav table's
  section of that name** (`ProviderKeyList.ts`, `settingsNav.ts`): its
  sibling heading, "Coding plans", does not match its section
  ("Subscriptions"), so reading the nav is entry 13 of
  `2026-12-15-ui-kit-bypasses-left-open.md`, a wording call.
- **The terminal's tone colours and glyphs**: no status colour is read
  outside `TONE_PAINT` and no glyph is typed outside
  `packages/cli/src/tui/ui/glyphs.ts`; the headless output reads
  `runStatusLabel` and `scriptStage`'s copy.
- **The trace viewer**: its one status (a failed load) reads
  `statusGlyph`.
- **The provider key line with a link and no warning**
  (`ProviderKeyList.ts`) keeps its hand-written `status-mark tone-warning`
  span: `renderToneLine` would draw the warning mark beside a line that
  states no warning.
