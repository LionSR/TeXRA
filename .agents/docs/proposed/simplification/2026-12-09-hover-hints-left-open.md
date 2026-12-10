# Hover hints decided once in the kit: what the 2026-12-09 audit left open

Date: 2026-12-09
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). The UI
merged since 2026-12-07 (#15416, #15420, #15428, #15429) adds no custom SVG,
colour literal, inline style, raw `<wa-icon>` or hand-built control, and the
terminal names no glyph, colour or border outside `packages/cli/src/tui/ui/`
that an earlier note does not already list. The PR that adds this note
decides a button's hover hint once, in `wa/actionButtons.ts`:

- an icon-only button with an `id` shows its label as its tooltip unless
  `tooltip` words it otherwise, which deletes the 22 `tooltip:` lines that
  repeated the label (entry 2 of
  `.agents/docs/proposed/simplification/2026-12-07-recurring-icons-left-open.md`);
- a button bound to a key names it as `shortcut`: the hint ends with
  `(key)` and `aria-keyshortcuts` states it, where six request-card
  buttons wrote ` (y)`, ` (n)`, ` (k)`, ` (r)`, ` (d)` and ` (e)` into a
  `title` or a `tooltip` by hand (the grant's ` (a)` stays in its
  tooltip: the key grants without opening the menu its trigger opens);
- a figure whose detail is in a tooltip is `renderTooltipAnchor`
  (`wa/tooltipAnchor.ts`), a tab stop, read by the usage strip's three
  anchors and the context card's stats;
- the task list's icon has one owner, `ACTION_ICON.tasks` (entry 5 of the
  2026-12-07 note).

## Open

1. **Six icon buttons still have no `id`** (`wa/CopyButton.ts`,
   `progress/components/ScriptStage.ts`, `welcomeBands.ts`, the message
   line's open button in `logFormatters/messageFormatters.ts`, and the
   desktop's `dockControls.ts` and `overlayDialog.ts`), so they show the
   native `title` while every other icon button shows a `wa-tooltip`. Each
   renders more than once in a shadow root, so an `id` needs a per-row
   suffix; whether the kit mints one is a design call.
   Landed 2026-12-10: an icon-only button's `id` is required
   (`IconActionButtonOptions` in `wa/actionButtons.ts`), so an icon button
   always shows a `wa-tooltip` and only a labeled one can name a native
   `title`. Each of the six takes the id its caller already holds: the
   message row's id, the child run's, the dock group's and tab's, and the
   dialog's prefix; a copy button numbers its instances, since it renders
   into a shared light DOM. The desktop dialog's close button renders in
   place, because `renderElement` keeps only the first element and would
   drop the tooltip.
2. **The worktree chip, the run header's title and status mark and the run
   row's kind icon** keep hand-written `<wa-tooltip>` anchors that take no
   focus. Entry 3 of
   `.agents/docs/proposed/simplification/2026-12-05-pointer-only-controls-left-open.md`
   declined making them tab stops; `renderTooltipAnchor` would make them so,
   which is why they do not read it.

Entries 1, 3 and 4 of the 2026-12-07 note and the open entries of the notes
it names still stand.

## Checked and declined (2026-12-10)

- **The terminal's two horizontal rules as one kit component**
  (`packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`,
  `packages/cli/src/chat/tui/forms/ModelListForm.tsx`). The first is the
  banner's brand rule in `COLOR_HINT` above the wordmark; the second a
  quiet `COLOR_BORDER` divider that wraps its own line. They are two
  roles that share Ink's border props, not one rule written twice.
- **The slash palette on the kit's `Select`**
  (`packages/cli/src/chat/tui/commands/SlashPalette.tsx`). It shares the
  keyboard with the input bar (Tab completes, a single match leaves the
  arrows to history) and keeps both overflow markers visible mid-list,
  which `Select`'s centred window does not; its comment says so.
