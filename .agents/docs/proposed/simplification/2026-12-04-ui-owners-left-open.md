# UI written beside its owner: what the 2026-12-04 audit left open

Date: 2026-12-04
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). No UI
merged since the 2026-12-03 audit, so this one read the whole web kit
(`packages/texra/src/ui/`, the desktop renderer, the trace viewer) and the
terminal client (`packages/cli/src/`) again. It found no custom SVG, glyph
icon, colour literal or inline style that the earlier notes do not already
name. The PR that adds this note renders the status bar's keys with
`KeyHints`, runs `/model` and `/effort` on `AsyncListForm`, replaces three
hand clamps and three padded strings with `clampListIndex` and Ink's
`Spacer` and Box props, and gives a focused field and a page title one
declaration each. The open entries of
`.agents/docs/proposed/simplification/2026-12-03-action-icons-left-open.md`
and the notes it names still stand.

## Open

1. **The conversation's width and gutter have two owners.**
   `packages/texra/src/ui/styles/standalonePalette.css` sets
   `--conversation-width: 800px` and `--conversation-gutter: 28px`;
   `packages/texra/src/ui/progress/components/RunConversation.ts` sets
   760px and `--wa-space-m` on its host, and three rules repeat 760px as a
   fallback (`progress/styles/logEntryStyles.ts`, `styles/surfaceStyles.ts`).
   The palette is adopted by every shadow root, so on the desktop a
   component nested below the conversation reads 800px and 28px while the
   conversation's own children read 760px and 16px; the design harness
   shows the transcript's text inset from the palette's gutter. Deleting
   the palette's pair moved the transcript 20px, so which pair the desktop
   keeps is a design call. The owner afterwards is one token in
   `styles/litStyles.ts` behind a `--wa-*` input, as `--row-height` is.
2. **A control shown on hover has no touch fallback in four places.**
   `styles/messageHeaderStyles.ts` and `progress/styles/toolUseStyles.ts`
   show theirs under `@media (hover: none)`; the code block's copy button
   (`progress/styles/codeBlockStyles.ts`), a log entry's
   (`progress/styles/logEntryStyles.ts`), a run row's menu
   (`progress/components/RunTab.styles.ts`) and a project row's
   (`packages/desktop/src/renderer/desktopShell.css`) do not. The rule
   needs each site's selectors, so the shared part is the media query.
3. **A tooltip's anchor is focusable in some places only.** The usage
   panel's and the queued follow-ups' anchors carry `tabindex="0"`; the
   context gauge, the worktree chip, the usage cost and the run header's
   and run row's anchors do not, so a keyboard cannot reach their
   tooltips. The kit builds a tooltip only inside `wa/actionButtons.ts`;
   an anchor helper there would decide it once.
4. **The model picker draws its own search field**
   (`progress/components/ModelPicker.ts`): a native input with no focus
   treatment and none of the combobox wiring the desktop's command palette
   has (`packages/desktop/src/renderer/desktopCommandPalette.ts`), and both
   write the same Enter and arrow handling over `listMoveOfKey`.
   `renderFilterField` (`wa/filterField.ts`) takes no keydown handler
   today.
5. **A run row states its age twice.** The row draws `wa-relative-time`
   and its tooltip `formatRelativeTime` (`copy/format.ts`), whose wording
   differs ("yesterday" against "1d ago").
6. **Conversation text has three line heights** at `--font-size-reading`:
   1.55 in `UserMessage.ts`, 1.6 for a model's message in
   `progress/styles/logEntryStyles.ts`, 1.5 in the composer.
7. **An attached task's transcript cannot scroll in the terminal.**
   `packages/cli/src/chat/tui/forms/TasksForm.tsx` cuts its own tail
   window where `ReaderPane.tsx` shows the same lines through
   `ScrollableModalText`; the form's input owns the arrow keys while it
   composes, so the two need one key owner first.
8. **The pointer gutter before a text input is written three ways**:
   `PromptInput` (`packages/cli/src/chat/tui/input/TextInput.tsx`), the
   user question's free-text line and the input bar. The last two cap the
   input's height in a box of their own.

## Checked and declined

- **A `Rule` component for the terminal's two top rules** (entry 2 of the
  2026-11-29 note): still two, and they differ in colour and content.
- **The agent list's gutter strings**
  (`packages/cli/src/chat/tui/panes/SubagentList.tsx`). The tick, the depth
  indent and the fold mark are one coloured, `aria-hidden` span; as boxes
  they would be three.
- **A shared `Esc closes` hook.** Each of the five handlers gates Esc on a
  different condition and three do other work in the same handler.
- **The desktop's unsaved-file dot as `.status-indicator`.** It shows no
  status tone and is a pixel smaller on purpose.
- **A numeric caption declaration** for `captionDeclarations` beside
  `tabular-nums`: two lines at four sites, one of which is already the
  shared one.
