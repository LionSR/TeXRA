# Declaration groups written per component: what the 2026-12-06 audit left open

Date: 2026-12-06
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). No UI
merged since the 2026-12-05 audit, and a scan of the web kit
(`packages/texra/src/ui/`, the desktop renderer, the trace viewer) and the
terminal client (`packages/cli/src/`) found no custom SVG, glyph icon,
colour literal, inline style, native control or icon literal that the
earlier notes do not name. What it found is the same few CSS declarations
written out in each component's rule, in spellings that had drifted: text
that keeps its line breaks was `pre-wrap` with `overflow-wrap: anywhere` at
eight rules (the two growing text areas among them), with the deprecated
`word-break: break-word` at four and with both at two. The PR that adds this note gives five such groups one owner
each (`preservedTextDeclarations`, `buttonResetDeclarations`,
`iconBoxDeclarations` and `growingTextareaDeclarations` in
`packages/texra/src/ui/styles/controlStyles.ts`, `fillColumnDeclarations`
in `packages/texra/src/ui/styles/commonViewStyles.ts`) and closes the reset
half of entry 1 of
`.agents/docs/proposed/simplification/2026-11-30-ui-kit-bypasses-left-open.md`.
The open entries of
`.agents/docs/proposed/simplification/2026-12-05-pointer-only-controls-left-open.md`
and the notes it names still stand.

## Open

1. **The desktop's own stylesheets cannot read a fragment.**
   `packages/desktop/src/renderer/styles.css`, `dockStyles.css`,
   `reviewPane.css` and `desktopShell.css` are plain CSS, so they repeat
   what a Lit rule interpolates: the one-`em` icon square
   (`.desktop-editor-tree-icon`), the preserved text of a log entry
   (`.desktop-log-entry-content`), a `--control-size-s` icon cell at two
   rules, and `width: 100%; height: 100%; min-width: 0; min-height: 0` at
   eight. The kit reaches the light DOM as classes in a `shared` layer
   (`packages/texra/src/ui/styles/documentStyles.ts`), and an unlayered
   desktop rule beats a layered class: `.desktop-editor-tree-icon` is also
   set to `display: block` by an earlier rule, so moving it onto a kit
   class changes its box. Each move wants a look in the design harness
   (`packages/desktop/design-harness/`).
2. **Four rules keep line breaks without the long-word break**:
   `.workflow-proposal__instruction pre`
   (`progress/components/ProposalRequestPanel.styles.ts`),
   `.banner-content--model pre` (`styles/markdownStyles.ts`), a plugin's
   description (`settings/components/plugins/PluginCard.ts`) and a LaTeX
   dependency's (`settings/tabs/LaTeXTab.styles.ts`); streamed model text
   uses `overflow-wrap: break-word` (`progress/styles/logEntryStyles.ts`).
   `anywhere` also shrinks the box's minimum width, so adding it can change
   how a flex row lays out: a visible change per site.
3. **A flex column that fills has four more spellings.** `flex: 1` (a zero
   basis) in `progress/progressAppStyles.ts` and
   `progress/components/RunConversation.ts`, and columns without
   `min-width: 0` in `progress/components/SessionDrawer.ts` and
   `progress/styles/logStyles.ts`. `fillColumnDeclarations` is `flex: 1 1
   auto`; whether the zero-basis ones may take it depends on each one's
   siblings.

## Checked and declined

- **A `.tabular-nums` or thin-scrollbar fragment.** Each is one declaration
  at its sites (19 and 9); a fragment would be as long as what it replaces.
- **`fillColumnDeclarations` for `:host` in
  `progress/components/ConversationContent.styles.ts` merged with
  `.conversation-content`.** The host also paints the surface; one selector
  list would move that fill onto the inner box.
- **Scrolling an attached task's transcript with `ScrollableModalText`**
  (entry 7 of the 2026-12-04 note). The reader keeps its offset when rows
  arrive, so a live task would stop following its tail; it needs a
  follow-the-end rule as well as one owner for the arrow keys.
