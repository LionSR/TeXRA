# UI kit bypasses: what the 2026-11-30 audit left open

Date: 2026-11-30
Status: proposed

Origin: the scheduled audit for UI code written beside the kit
(`packages/texra/src/ui/wa/`, `packages/texra/src/ui/styles/`,
`packages/cli/src/tui/ui/`). Its scan covered the commits since the
2026-11-29 audit: the dark palette and theme switching (#15317) and the
project collapse fix (#15315) are the new UI. The PR that adds this note
deletes the bridge tokens and style rules nothing reads, gives a floating
surface's fill, border and top-edge highlight three tokens in
`styles/litStyles.ts`, outlines a Markdown image with `--border-hairline`,
and draws the desktop's two "shows a hidden request" buttons with
`revealButton`. The open entries of
`.agents/docs/proposed/simplification/2026-11-29-ui-kit-bypasses-left-open.md`
and the notes it names still stand.

The scan found no custom SVG or glyph icon, no inline style beyond a
`--tree-depth` property, and no terminal glyph, colour or bordered box
outside `packages/cli/src/tui/ui/` beyond the diff bands
`packages/cli/src/tui/ui/colors.ts` already explains.

## Open

1. **A native button's reset is written per component.** Seven rules drop
   a `<button>`'s border, fill and font before styling it as a row or a
   chip: `.choice` and `.level` in `progress/components/ModelPicker.ts`,
   `.chips` in `PlanUsageMeters.ts`, `.task-row` in
   `BackgroundTasksPanel.ts`, `.run-chip` in `RunHeader.ts`, `.tab` in
   `RunTab.styles.ts` and `.catalog-row-select` in
   `settings/components/shared/SettingsCatalog.styles.ts`. Five of them are
   rows, and the kit's row is `.btn-ghost.is-row` through
   `renderLabeledActionButton`. Moving a row changes its height and hover
   on one host or the other, so each wants a look in the design harness
   (`packages/desktop/design-harness/`) first.
   Landed 2026-12-06: the reset itself is `buttonResetDeclarations`
   (`styles/controlStyles.ts`), read by all seven and by
   `button.clickable-link`. Moving the five rows onto `.btn-ghost.is-row`
   is still open.
2. **Two ways to hear that the theme changed.** The desktop pushes
   `setTheme` from `main.ts` through `projectWorkbench.ts` to each editor,
   the review pane and the terminal pane; the transcript's
   `TerminalOutput.ts` subscribes to `onWaColorSchemeChange`
   (`wa/waColorScheme.ts`), a listener set with its own microtask batching.
   Monaco needs the theme kind (high contrast is not a colour scheme), so
   the subscription cannot replace the push as it stands; one of the two
   should carry the kind and the other go.
3. **The desktop's dialogs read a palette token.**
   `packages/desktop/src/renderer/styles.css` paints both dialogs with
   `--desktop-shadow-lg`, which has no `--wa-*` name; `--wa-shadow-l` is a
   shorter, lighter shadow. Either the bridge gets the larger step or the
   dialogs take `--wa-shadow-l`: a design call.
4. **`.btn-primary`'s pressed fill mixes toward `#000000`**
   (`styles/controlStyles.ts`). It is the one colour literal in a skin; the
   mix kept white-on-blue at AA, and no token names "darker".
5. **Monaco's context menu and quick input** now take `--menu-border`,
   `--wa-shadow-m` and the edge highlight, as the popover and the listbox
   do. Their radius (`--border-radius-medium`) still differs from the
   listbox's (`--border-radius`).

## Checked and declined

- **Deleting the five registered icons no template names** (`arrow-right`,
  `box-archive`, `minus`, `thumbtack`, `thumbtack-slash` in
  `wa/iconNames.ts`). A plugin names its tools' icons as plain strings from
  that list (`DRAWN_ICONS` in
  `progress/formatters/logFormatters/toolFormatters.ts`), so the list is a
  vocabulary installed plugins may use, not only what the app draws.
- **A missing icon behind Web Awesome's own controls.** Its components ask
  the built-in `system` library for their glyphs (the clear button's
  `circle-xmark`, the caret, the check), not the `default` one the kit
  replaces, so the filter field's clear button draws.
- **A third top rule in the terminal** (entry 2 of the 2026-11-29 note).
  `SlashPalette.tsx`'s single border is a whole `BorderedPanel`, not a
  rule; the count is still two.
