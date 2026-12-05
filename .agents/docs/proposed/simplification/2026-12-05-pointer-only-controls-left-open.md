# Controls only a mouse reaches: what the 2026-12-05 audit left open

Date: 2026-12-05
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). The UI
commits since the 2026-12-04 audit add no custom SVG, glyph icon, colour
literal, inline style or native control the earlier notes do not name, so
this run took entries 2, 3 and 4 of
`.agents/docs/proposed/simplification/2026-12-04-ui-owners-left-open.md`.
The PR that adds this note gives a control shown on hover one resting
opacity (`--opacity-hover-reveal`, `packages/texra/src/ui/styles/litStyles.ts`)
that a screen with nothing to hover sets to full, gives the model picker's
and the command palette's filter one key handler (`handleFilterListKey`,
`packages/texra/src/ui/wa/keyActivation.ts`), has the model picker's search
name its active row as the palette's does, and lets the keyboard reach the
usage cost's and the context statistics' tooltips. The other open entries of
that note and of
`.agents/docs/proposed/simplification/2026-12-03-action-icons-left-open.md`
still stand.

## Open

1. **The model picker's search is still a native input**
   (`packages/texra/src/ui/progress/components/ModelPicker.ts`). The kit's
   skin for a search that owns a band, `.input-plain`, is the command
   palette's size (`--height-header`, `--font-size-lg`), too large for a
   20rem popover. Moving the picker onto `wa-input` needs a compact step of
   that skin first, which is a look to choose.
2. **Why a model is unavailable is a native `title` on a disabled row**
   (`ModelPicker.ts`). A keyboard or a touch screen never shows it, and the
   design system asks that a failure be shown where it happened. Drawing the
   reason under the model's name changes the row's height.
3. **Three tooltips are still out of the keyboard's reach.** The run
   header's title (its tooltip is the run's label) and status mark
   (`packages/texra/src/ui/progress/components/RunHeader.ts`) and the run
   row's kind icon (`RunTab.ts`). Each would be a tab stop that does
   nothing in a header or a list a person tabs through often; the status
   mark's notice is also the conversation's own banner. The worktree chip's
   tooltip repeats the folder the chip shows.

## Checked and declined

- **A tooltip anchor helper in `wa/actionButtons.ts`.** The anchors are a
  span, a list item, a heading, a tag and an icon; a helper would take the
  element as an option and return one tag.
- **`PromptInput` for the user question's free-text line and the input
  bar** (entry 8 of the 2026-12-04 note). The input bar's gutter is dimmed
  and hidden from a screen reader, and its box holds the disabled message
  in place of the input; the question's line alone would leave two ways.
- **One wording for a run row's age** (entry 5 of the 2026-12-04 note). The
  row draws the narrow form for its width and its accessible name the long
  one; both come from the platform's relative-time format.
