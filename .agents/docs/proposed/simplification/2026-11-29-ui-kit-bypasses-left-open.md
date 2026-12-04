# UI kit bypasses: what the 2026-11-29 audit left open

Date: 2026-11-29
Status: proposed

Origin: the scheduled audit for UI code written beside the kit
(`packages/texra/src/ui/wa/`, `packages/texra/src/ui/styles/`,
`packages/cli/src/tui/ui/`). Its scan covered the commits since the
2026-11-28 audit: the welcome page (#15299) and the terminal's `/model` and
`/effort` forms (#15275) are the new UI. The PR that adds this note has the
summary builder cut its own detail, builds the `/model` row's line in one
function, counts two popups' row reserves from `borderedPanelChromeRows`,
draws the model picker's empty line with `renderEmptyMessage`, gives the
welcome page `formatResultCount` and one name for its lead column, and
moves `truncateDeclarations` into `styles/controlStyles.ts`. It closes
entry 1 of
`.agents/docs/proposed/simplification/2026-11-28-ui-kit-bypasses-left-open.md`,
entry 19 of the 2026-11-25 note and the two popups of entry 10 of the
2026-11-27 note; the rest of those notes still stands.

The scan found no custom SVG or glyph icon (the brand mark in
`copy/texraMark.ts` is the one inline SVG, and the one colour literal), no
inline style beyond a `--tree-depth` property, and no terminal glyph or
colour literal outside `packages/cli/src/tui/ui/`.

## Open

1. **"Ready" has a fourth form.** The welcome page's model row
   (`.ready` in `packages/texra/src/ui/progress/components/WelcomePage.ts`)
   is `check` and the word in `--color-success`. It joins entry 5 of the
   2026-11-27 note: which mark and which green stay is a design call, and
   `statusGlyph` with a `tone-*` class is the owner once it is made.
   Landed 2026-12-02: every ready, set or installed mark is the success
   tone's glyph (`statusGlyph`) in the tone's colour, through
   `statusMarkStyles` (`wa/statusIcons.ts`); a missing LaTeX dependency is
   the danger tone's. `--color-status-ok`, `--color-status-error`, the
   testing bridge tokens and `statusCheckIconStyles` are gone.
2. **A top rule is drawn twice in the terminal.** The `/model` form's
   reasoning strip (`packages/cli/src/chat/tui/forms/ModelListForm.tsx`) and
   the session header
   (`packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`) each
   write a `Box` with five border props to get one line. They differ in
   colour, width and what the box holds, so a shared rule component would
   take all three as props; left until a third rule appears.
3. **The reasoning levels are drawn three ways.** The web picker writes
   `role="radio"` buttons (entry 1 of the 2026-11-27 note), the `/model`
   strip brackets the chosen level in a line of text, and `/effort` is a
   `Select`. The labels and the level in effect have one owner
   (`packages/texra/src/shared/model/modelPicker.ts`); the control does not.
4. **`UserQuestion.tsx`'s chrome rows** (`COMPACT_USER_QUESTION_CHROME_ROWS`,
   `FULL_USER_QUESTION_CHROME_ROWS`) and `PLAN_APPROVAL_GOAL_NOTICE_ROWS`
   are still hand sums over a `BorderedPanel`; each also counts margins and
   rows its own body draws, so each wants an Ink render check before it
   reads `borderedPanelChromeRows`.
   **Closed on 2026-12-04.** The question card reads
   `borderedPanelChromeRows` (which now takes the footer's margin) and names
   its own section margins and the prompt's two kept rows; an Ink render at
   widths 30 to 120 and heights 6 to 40 is unchanged. The plan card's
   notice rows went with the approval cards' (entry 10 of the 2026-11-27
   note).
5. **Closed on 2026-11-30.** `renderSettingsChoiceRow`
   (`wa/settingsSection.ts`) is the segmented settings row: the approval
   policy, the desktop theme and the two LaTeX choices (math markup,
   formatter) use it, and the select row is gone. The e2e helper picks the
   theme through the radio.

## Checked and declined

- **The picker item's `disabled` beside `disabledReason`**
  (`packages/cli/src/runtime/models/modelAccess.ts`). `Select` reads
  `disabled` on every item; deriving it at the form would add a mapping for
  one boolean.
- **`modelAccessSelection.ts`'s typed `·`.** It joins two clauses of one
  sentence that ends in a full stop, not a list of facts.
- **A shared owner for the forms' loading labels** (entry 13 of the
  2026-11-27 note). Seven of the nine labels are said once; the two pairs
  ("Loading models…", "Loading skills…") name what each form loads, and a
  copy table for them would be longer than the four strings.
