# A layout or style its owner already decides: open items

Date: 2026-12-12
Status: proposed
Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand), in the
two runs (2026-12-04 and 2026-12-12) that looked for a size, a tone or a
rule set one module owns and a second site works out again. This note
replaces the two daily notes of that name, whose text is in git history.

## Open

1. **An attached task's transcript cannot scroll in the terminal.**
   `packages/cli/src/chat/tui/forms/TasksForm.tsx` cuts its own tail window
   (the newest rows under `previousRowsText`) where
   `packages/cli/src/chat/tui/panes/ReaderPane.tsx` shows the same lines
   through `ScrollableModalText`. The form's input owns the arrow keys
   while it composes, so the two need one key owner first.
2. **A form's failure is drawn two ways.** `renderAsyncListFormTransient`
   (`packages/cli/src/chat/tui/forms/_shared/FormFrame.tsx`) and the busy
   frame in `packages/cli/src/chat/tui/commands/slashForms.tsx` print the
   error as plain text inside a danger-toned frame titled "… · error",
   where `packages/cli/src/chat/tui/forms/_shared/TextEntryForm.tsx` and
   `/login` use `ToneLine`. The frame already says error twice (its colour
   and its title), so the marker would be a third; which form stays is a
   visible call.
   Decided 2026-12-18, no change: a framed failure and an inline one are
   different layouts. The frame is a form that has nothing but its error
   to show, so its tone and title already mark it; a `ToneLine` is an
   error under a form that keeps its fields, where the mark is what sets
   the line apart.
3. **The tool edit card's diff stops short of its frame.**
   `EDIT_DIFF_PADDING = 6`
   (`packages/cli/src/chat/tui/modals/ToolEditRequest.tsx`) is neither the
   bordered card's four columns of chrome nor the compact card's none, so
   the diff bands end two and six columns early. The card hands its body
   the right width; whether the diff takes it is a visible call.
   Landed 2026-12-18: the diff takes `bodyWidth`, and the constant and the
   card's own window-size read are gone.
4. **The model list's warning mark names its own colour.**
   `packages/texra/src/ui/settings/components/profile/ModelSelectionList.ts`
   builds a warning icon classed `model-row-icon--warning`, coloured by
   `--wa-color-list-warning-fg` (`ModelSelectionList.styles.ts`), in a
   component that adopts `statusMarkStyles`. Inside the editor that token
   is the list's own warning colour, so whether a list row follows the
   list or the status tone is the call.
5. **The conversation's width and gutter have two owners.**
   `packages/texra/src/ui/styles/standalonePalette.css` sets
   `--conversation-width: 800px` and `--conversation-gutter: 28px`;
   `packages/texra/src/ui/progress/components/RunConversation.ts` sets
   760px and `--wa-space-m` on its host, and rules in
   `progress/styles/logEntryStyles.ts` and `styles/surfaceStyles.ts` repeat
   760px as a fallback. The palette is adopted by every shadow root, so on
   the desktop a component nested below the conversation reads 800px and
   28px while the conversation's own children read 760px and 16px.
   Deleting the palette's pair moved the transcript 20px, so which pair
   the desktop keeps is a design call. The owner afterwards is one token
   in `styles/litStyles.ts` behind a `--wa-*` input, as `--row-height` is.

## Checked and left

- **A `useFormFrameBody` hook** for the callers that compute
  `formFrameContentWidth` and `formFrameChromeRows` beside `<FormFrame>`:
  two of them need the answer before the frame renders, so the frame
  cannot hand it down, and a hook that returns the two numbers only
  forwards.
- **A shared "Esc closes" hook** for the terminal: each handler gates Esc
  on a different condition and several do other work in the same handler.
- **`PromptInput` for the input bar's pointer gutter**
  (`packages/cli/src/chat/tui/panes/InputBar.tsx`): the bar's gutter is
  dimmed and hidden from a screen reader, and its box holds the disabled
  message in place of the input.
- **The agent list's gutter strings**
  (`packages/cli/src/chat/tui/panes/SubagentList.tsx`): the tick, the depth
  indent and the collapse mark are one coloured, `aria-hidden` span; as boxes
  they would be three.
- **The desktop's two `h2` treatments** (`.desktop-overlay-title`, the log
  viewer's header): two sites, five lines, no kit owner to read.
- **Plan usage windows drawn in Settings and in the progress view**: the
  same data in two grids, two sites.
- **A numeric caption declaration** for `captionDeclarations` beside
  `tabular-nums`: two lines at a handful of sites.
