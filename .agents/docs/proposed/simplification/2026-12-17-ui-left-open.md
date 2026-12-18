# The UI and CLI after the 2026-12-17 sweep: what still needs the owner

Date: 2026-12-17
Status: proposed
Origin: the Thursday UI and CLI sweep (web UI written beside the kit), with
the missed Wednesday theme (one interaction per implementation: wording in
`@ui/copy`, status and tone from one table). It first finished the four
decisions the 2026-12-15 sweep held for PR #15554; all four had already
landed on `main` (the frame colour and the grant line in #15561, the
proposal card's compact body in #15560, and the headless request prompts
went with the terminal prompting path in #15567).
It then read the UI merged since 2026-12-15 (#15679, #15683, #15685 to
#15689). Entries it decided say so in their own notes.

## Open

1. **Adjacent thoughts read as one row on the web and as several in the
   terminal.** #15687 groups consecutive Thinking rows of a stage in
   `updateTurnLayout` (`packages/texra/src/ui/progress/turnLayout.ts`) and
   strips a thought's bold heading lines while it streams
   (`formatBannerContentTemplate`, `bannerFormatters.ts`). The terminal
   prints each finished row once to native scrollback
   (`packages/cli/src/chat/tui/render/transcriptRowLines.ts`), so it cannot
   join a thought to one already printed. The same reading in both needs
   the projector to emit a joined row (one owner, read by both hosts) or
   the terminal to hold a thought back until the next row is known, a
   change to what the live region keeps.
   Checked 2026-12-18 and still open (entry 2 of
   `2026-12-18-terminal-left-open.md`): neither design is clearly simpler.
2. **The received message's open arrow does not turn in a right-to-left
   view.** `formatReceivedMessageTemplate`
   (`packages/texra/src/ui/progress/formatters/logFormatters/messageFormatters.ts`)
   draws `arrow-right` through `renderIconActionButton`, which takes no
   class for its icon, so the button cannot carry `.mirror-in-rtl` as the
   chevrons beside it do. The general fix is for `waIcon` to mirror the
   icons that point along the line by name, which would also drop the
   hand-written class at four sites (`BackgroundTasksPanel.ts`,
   `RunTab.ts`, `RunHeader.ts`, `ScriptStage.ts`, which PR #15693 held
   while this run read them). The disclosure chevron already flips by its
   own rule, so the two rules must not stack.
   Landed 2026-12-18 (`waIcon` and `iconGlyph` add `.mirror-in-rtl` to
   `arrow-right`, `chevron-left` and `chevron-right` by name; the four
   hand-written classes and the disclosure chevron's own flip are gone, and
   its open rotation comes after the mirror).
3. **Monaco's menus round with a different radius than the kit's
   listbox** (entry 17 of `2026-12-15-ui-kit-bypasses-left-open.md`):
   `--border-radius-medium` against `--border-radius`. The design system
   says overlays are 10px, which neither is on the desktop, so the right
   step is a design call before either moves.
4. **The terminal's "No calls yet" and "No model connected" have no copy
   owner** (`packages/cli/src/chat/tui/panes/ScriptStagePopup.tsx`,
   `packages/cli/src/chat/tui/panes/StatusBar.tsx`). Their web
   counterparts are in `ScriptStage.ts` and `copy/onboarding.ts`, which
   PR #15693 held while this run read them; it has since merged, so the
   next run can compare the words.
   Checked 2026-12-18, no change: the words differ. The web script stage
   draws no empty state at all, and the web's no-model line is
   `CREDENTIAL_LOST_NOTICE`'s sentence ("No model is available. Connect a
   subscription or add an API key to continue.") where the bar shows a
   short chip beside `/login`; the extension's status pill says
   `ONBOARDING_CARD_TITLE`. One owner means rewording one surface, which is
   a wording call.

## Checked and left

- **`inlineRenameField` has one caller since #15688**
  (`packages/texra/src/ui/wa/inlineRename.ts`, read by
  `progress/components/runRename.ts`). It is the deeper of the two (focus
  on mount, finish once, the composition Enter) and keeps its regression
  test; the thin one is `renameRunField`, which fixes the label and the
  event for its two readers (`RunTab.ts`, `RunHeader.ts`). Folding either
  into the other moves code without removing an element.
- **The desktop's welcome and starting panels**
  (`packages/desktop/src/renderer/main.ts`) beside `renderEmptyState`:
  the welcome panel is a page with a title, a list and two actions, and
  the starting panel a status line that changes while the service
  drains; neither is an empty state.
