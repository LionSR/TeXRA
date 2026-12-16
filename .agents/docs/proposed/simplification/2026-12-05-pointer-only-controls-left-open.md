# Controls and hints only a mouse reaches: open items

Date: 2026-12-05
Status: proposed
Origin: the scheduled audit for UI written beside the kit, runs of
2026-12-05 (controls only a pointer reaches) and 2026-12-09 (hover hints
decided once in the kit). This note keeps what the two runs left open; the
rest of their text is in git history.

## Open

Each item changes what a person sees or where the Tab key stops.

1. **The model picker's search is a native input**
   (`packages/texra/src/ui/progress/components/ModelPicker.ts`). It shares
   its key handling with the desktop's command palette
   (`handleFilterListKey`, `packages/texra/src/ui/wa/keyActivation.ts`),
   but the kit's skin for a search that owns a band, `.input-plain`, is the
   palette's size (`--height-header`, `--font-size-lg`), too large for a
   20rem popover. Moving the picker onto `wa-input` needs a compact step
   of that skin first, which is a look to choose.
2. **Why a model is unavailable is a native `title` on a disabled row**
   (`ModelPicker.ts`). A keyboard or a touch screen never shows it, and the
   design system asks that a failure be shown where it happened. Drawing
   the reason under the model's name changes the row's height.
3. **Four tooltips are out of the keyboard's reach.** The run header's
   title (its tooltip is the run's label) and status mark
   (`packages/texra/src/ui/progress/components/RunHeader.ts`), the run
   row's kind icon (`RunTab.ts`) and the worktree chip (`WorktreeChip.ts`)
   keep hand-written `<wa-tooltip>` anchors that take no focus.
   `renderTooltipAnchor` (`packages/texra/src/ui/wa/tooltipAnchor.ts`)
   would make each a tab stop that does nothing in a header or a list a
   person tabs through often; the status mark's notice is also the
   conversation's own banner, and the worktree chip's tooltip repeats the
   folder the chip shows. Declined twice for that reason; it stays open as
   a decision, not as work.
