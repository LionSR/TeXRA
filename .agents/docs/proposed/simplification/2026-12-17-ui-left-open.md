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
2. **The received message's open arrow does not turn in a right-to-left
   view.** `formatReceivedMessageTemplate`
   (`packages/texra/src/ui/progress/formatters/logFormatters/messageFormatters.ts`)
   draws `arrow-right` through `renderIconActionButton`, which takes no
   class for its icon, so the button cannot carry `.mirror-in-rtl` as the
   chevrons beside it do. The general fix is for `waIcon` to mirror the
   icons that point along the line by name, which would also drop the
   hand-written class at four sites; three of them
   (`BackgroundTasksPanel.ts`, `RunTab.ts`, `RunHeader.ts`) and
   `ScriptStage.ts` are held by open PR #15693, and the disclosure chevron
   already flips by its own rule, so the two rules must not stack.
3. **Monaco's menus round with a different radius than the kit's
   listbox** (entry 18 of `2026-12-15-ui-kit-bypasses-left-open.md`):
   `--border-radius-medium` against `--border-radius`. The design system
   says overlays are 10px, which neither is on the desktop, so the right
   step is a design call before either moves.

## Checked and left

- **`inlineRenameField` has one caller since #15688**
  (`packages/texra/src/ui/wa/inlineRename.ts`, read by
  `progress/components/runRename.ts`). It is the deeper of the two (focus
  on mount, finish once, the composition Enter) and keeps its regression
  test; the thin one is `renameRunField`, whose two readers (`RunTab.ts`,
  `RunHeader.ts`) are held by #15693.
- **The desktop's welcome and starting panels**
  (`packages/desktop/src/renderer/main.ts`) beside `renderEmptyState`:
  the welcome panel is a page with a title, a list and two actions, and
  the starting panel a status line that changes while the service
  drains; neither is an empty state.
- **The terminal's "No calls yet" and "No model connected"**
  (`ScriptStagePopup.tsx`, `StatusBar.tsx`): the web's counterparts live
  in `ScriptStage.ts` and `copy/onboarding.ts`, both held by #15693.
