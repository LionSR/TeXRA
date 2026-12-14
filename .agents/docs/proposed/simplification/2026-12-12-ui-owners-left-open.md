# A layout or style its owner already decides: what the 2026-12-12 audit left open

Date: 2026-12-12
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). A scan of
the web kit (`packages/texra/src/ui/`), the desktop renderer, the trace
viewer, the extension's webview shell and the terminal client for a custom
SVG, colour literal, inline style, raw `<wa-icon>`, font size, z-index,
hand-written truncation, hover media query, terminal glyph, colour or border
found none that an earlier note does not name. What it found is structural:
a size, a tone or a rule set that one module owns and a second site works
out again.

The PR that adds this note:

- has a request card hand its body the columns its border leaves
  (`ConfirmCard`, `packages/cli/src/chat/tui/modals/ConfirmCard.tsx`), where
  six cards measured the window again;
- has a compact list form size its own list
  (`packages/cli/src/chat/tui/forms/_shared/ListForm.tsx`): `/login` and
  `/approval` asked for every item and lost the key row and bottom border to
  the clip, and `compactVisibleItems` is gone;
- asks `texra init`'s three questions on that list form
  (`packages/cli/src/init/runInitWizard.tsx`), as `texra config` does, and
  drops `Select`'s `initialIndex`, which only the wizard named;
- shows `/login`'s load failure as a `ToneLine`;
- styles the desktop's Files tree once
  (`packages/desktop/src/renderer/styles.css`): the second rule set in
  `desktopShell.css` turned the list's scrolling off inside a pane that
  cannot scroll it, so a long tree was cut off;
- drops three rules from the extension's webview stylesheet
  (`packages/extension/src/common/styles/common.css`) that no light-DOM
  element reads;
- reads `statusMark` (`packages/texra/src/ui/wa/statusIcons.ts`) where the
  compaction row and a tool call's status badge decided "spinner while
  running" from parts, and paints two settings warning lines with the kit's
  warning tone.

## Open

1. **Settings rows built by hand beside the kit's row.** `settingsRowStyles`
   (`packages/texra/src/ui/styles/controlStyles.ts`) says the tabs use one
   row hierarchy, and three components define their own: the Git tab's two
   `.input-row` fields (`packages/texra/src/ui/settings/tabs/GitTab.ts`),
   the custom endpoint and the provider switch in
   `packages/texra/src/ui/settings/components/profile/ProviderKeyList.ts`,
   and the helper model row in
   `packages/texra/src/ui/settings/components/profile/ModelSelectionList.ts`.
   The skeleton (`settings-row` > text + control) is also written out five
   times, three of them inside `packages/texra/src/ui/wa/settingsSection.ts`.
   A `renderSettingsRow({ label, help, control })` the toggle, number and
   choice rows build on would cover them, at about 60 to 80 lines. It moves
   label widths (80px, 120px, none) and the indent under a toggle at every
   site, so it needs the settings pages open side by side. The provider
   switch binds `?checked` where the kit row binds `.checked` with `live`,
   so after a rejected write it can keep showing the stale state; that part
   is a bug whichever row draws it.
   Landed 2026-12-13 in #15487: the provider switch is now the kit's
   `renderSettingsToggleRow`, which binds `.checked` with `live`. The model
   list's switch keeps `?checked`, which the desktop e2e reads as an
   attribute.
2. **A settings section's wrapper is spelled four ways** around
   `renderSettingsSectionHeading`: a `<section>` with the heading outside
   `.settings-section` (`PrivacyTab.ts`, `SubscriptionSection.ts`),
   `.category-section` (`ApprovalTab.ts`, its only user), the heading inside
   `.settings-section` (`LaTeXTab.ts`, `GitTab.ts`) and component wrappers
   with their own margin (`ProviderKeyList.ts`, `ModelSelectionList.ts`).
   One `renderSettingsSection({ heading, body })` decides the spacing once;
   the margins collapse differently today, so sections move by a few pixels.
3. **The model list's warning mark names its own colour.**
   `ModelSelectionList.ts` builds a warning icon classed
   `model-row-icon--warning`, coloured by `--wa-color-list-warning-fg`
   (`ModelSelectionList.styles.ts`), in a component that adopts
   `statusMarkStyles`. Inside the editor that token is the list's own
   warning colour, so whether a list row follows the list or the status
   tone is the call.
4. **The Review pane rebuilds the file tree the editor draws with
   `wa-tree`.** `packages/desktop/src/renderer/reviewPane.ts` nests
   `wa-details` and buttons, indents them through an inline `--tree-depth`
   and carries about 45 lines of indentation and summary sizing in
   `reviewPane.css`; `packages/desktop/src/renderer/editorPane.ts` renders
   the same `EditorTreeNode` with `wa-tree-item`, which also gives arrow
   keys and one tab stop. The review list would look and move differently.
   Landed 2026-12-14: the Review pane renders `wa-tree` with the Files
   tree's row label (`renderTreeRowLabel`, `fileTree.ts`) and row styles,
   and its own tree CSS is gone. The old list also painted a white
   `wa-details` box behind each top-level folder and a closed folder icon
   on an open folder; the design harness's `desktop-review` scene shows
   the new list.
5. **The diff view sizes Monaco by hand.**
   `packages/desktop/src/renderer/TexraDiffView.ts` sets
   `automaticLayout: false` and runs its own `ResizeObserver`, with a branch
   for a missing `ResizeObserver` that Electron never takes; the source
   editor beside it sets `automaticLayout: true`. About 15 lines, and it
   needs the review pane opened, split and hidden in the real window.
   Landed 2026-12-13, the dead branch only: the view no longer checks for
   a missing `ResizeObserver`. The move to `automaticLayout` stays open.
   Landed 2026-12-14: the view sets `automaticLayout: true` and its own
   observer is gone.
6. **The window `resize` listener repeats the dock's `ResizeObserver`**
   (`packages/desktop/src/renderer/main.ts`): both lay out the visible
   surfaces, and the listener also fits every terminal that has a box, the
   same set. Six lines, verified only by resizing the real window.
   Landed by 2026-12-14 (#15509): `main.ts` holds no `resize` listener.
7. **The attached-task view budgets wrapped rows as one.**
   `packages/cli/src/chat/tui/forms/TasksForm.tsx` counts its composer as
   two rows and its notice as one, and both wrap: a long follow-up or the
   "That choice needs the window…" notice pushes the frame past its rows.
   `UserQuestion.tsx` bounds the same `PromptInput` with `maxDisplayRows`
   and `displayWidth`; the notice needs `wrap="truncate-end"` or a measured
   box as `ListForm`'s footer has.
8. **A form's failure is drawn two more ways.**
   `renderAsyncListFormTransient`
   (`packages/cli/src/chat/tui/forms/_shared/FormFrame.tsx`) and the busy
   frame in `packages/cli/src/chat/tui/commands/slashForms.tsx` print the
   error as plain text inside a danger-toned frame titled "… · error",
   where `TextEntryForm.tsx` and now `/login` use `ToneLine`. The frame
   already says error twice (its colour and its title), so the marker would
   be a third.
9. **The tool edit card's diff stops short of its frame.**
   `EDIT_DIFF_PADDING = 6` (`packages/cli/src/chat/tui/modals/ToolEditRequest.tsx`)
   is neither the bordered card's four columns of chrome nor the compact
   card's none, so the diff bands end two and six columns early. The card
   now hands its body the right width; whether the diff takes it is a
   visible call.

## Checked and declined

- **A `useFormFrameBody` hook** for the four callers that compute
  `formFrameContentWidth` and `formFrameChromeRows` beside `<FormFrame>`.
  Two of them need the answer before the frame renders, so the frame cannot
  hand it down, and a hook that returns the two numbers only forwards.
- **The settings disclosure toggle on `renderLabeledActionButton`** (entry 1
  of `2026-12-10-ui-kit-bypasses-left-open.md`). The toggle already draws
  the kit's `.disclosure-chevron` and turns it by the kit's rule; what is
  left is a row-wide button with a template for a label, which the labeled
  button does not take.
- **One reading line height** (entry 2 of the same note) and the hard-coded
  28px row heights: both still move what a person sees with no rule that
  picks the value.
- **The desktop's two `h2` treatments** (`.desktop-overlay-title`, the log
  viewer's header): two sites, five lines, no kit owner to read.
- **Plan usage windows drawn in Settings and in the progress view**: the
  same data in two grids, two sites.
