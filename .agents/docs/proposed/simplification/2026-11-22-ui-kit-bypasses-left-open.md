# UI kit bypasses: what the 2026-11-22 audit left open

Date: 2026-11-22
Status: proposed

Origin: the scheduled audit for UI code written beside the kit
(`packages/texra/src/ui/wa/`, `packages/cli/src/tui/ui/`). The PR that adds
this note lets a button's `kind` decide its Web Awesome appearance, drops the
`.icon-button` alias, gives errors and list removal one icon each, moves the
process command strip onto the shared inset focus ring, gives the desktop
and the request cards one rule for "is this key typing", and moves the TUI's
pointer prompt row and render-error line onto the kit.

## Open

1. **Closed.** The helper takes a template label, `current` and
   `expanded`, and the onboarding choices, project rows, review rows and
   composer chips are built through it.
2. **One row button outside the helper.** `SettingsCatalog.ts` writes a
   native `<button>` with `aria-current` for its row, because the row holds
   a two-line text block and a badge slot.
3. **Hard-coded row heights** beside `--row-height` and `--height-control*`:
   `ScriptStage.ts` (32px), `logEntryStyles.ts` (26px), and the desktop's
   `styles.css` and `desktopShell.css` (28 to 36px). Each wants a check in
   both themes and both hosts before it takes a token: none of them equals
   a token on both hosts (the extension's `--row-height` is 24px, the
   desktop's 30px), so each move changes a height somewhere.
   `NewTaskHero.ts`'s 24px is the hero glyph's box, not a row. The
   2026-11-26 run dropped `progressAppStyles.ts`'s 44px: the embedded
   placement is the desktop's, whose `--wa-height-header` is already 44px.
4. **The desktop's no-project panel** (`packages/desktop/src/renderer/main.ts`)
   builds the icon surface, heading and paragraph that `renderEmptyState`
   renders. It also holds a capabilities list and a primary action, which
   the helper has no slot for; `workbenchController.ts` puts its actions
   beside the empty state, and the panel could do the same and keep only
   the list and its card frame.
5. **`TerminalOutput.ts`'s focus ring** restates the inset ring under a
   `:has(.xterm-helper-textarea:focus-visible)` selector; the rule belongs in
   `focusRingStyles` if a second canvas widget needs it.
6. **`SlashPalette.tsx` is the TUI's one cursor list outside `Select`.** It
   needs arrows that pass through to input history, Tab to complete and Esc
   left to the text input; `Select` has none of the three.
7. **Closed on 2026-12-08.** `PromptInput` clips a bounded input to its
   `maxDisplayRows` beside the prefix, and `UserQuestion.tsx`'s answer row
   is a `PromptInput`. An Ink render of the free-text question at widths
   30 to 120 and heights 6 to 24, before and after, is identical; the
   other three prompts pass no bound and draw the tree they drew.

8. **Closed on 2026-11-30.** Every `RunHeader.ts` chip hints with a native
   `title`, as a file path does; the ancestor chips' `<wa-tooltip>`s and
   their ids are gone.
9. **`renderDisclosureToggle` (`wa/settingsSection.ts`)** still builds its
   own `wa-button` with a `.settings-disclosure-toggle` skin, because its
   content is a template (a name and a count). The chevron is the kit's;
   the skin is the remaining per-component one.

The 2026-11-23 run closed two entries: the run tab's expand toggle and the
script stage's Log toggle take their chevron from the button helper
(`expanded`), and the latexdiff file links are the kit's link button. Its
scan of the three hosts found no custom SVG or glyph icon in the web UI,
no color literal outside the palettes, and no TUI glyph, color or bordered
box outside `packages/cli/src/tui/ui/`.

The 2026-11-25 run rewrote entries 1, 2 and 4 to what the code holds now.
What it found and left open is in
`.agents/docs/proposed/simplification/2026-11-25-ui-kit-bypasses-left-open.md`.

## Checked and declined

- **A `useEscape` hook for the TUI.** Three standalone copies of a
  two-line `useInput` call; the hook would save a line each.
- **`renderBannerFrame` for the danger callouts** in `ProgressApp.ts`,
  `editorFileNotice.ts` and `editorPane.ts`. They are pane notices, not
  banners: the frame adds a `.banner-frame` wrapper whose styles those
  surfaces do not adopt. Only their icon disagreed, and that is fixed.
