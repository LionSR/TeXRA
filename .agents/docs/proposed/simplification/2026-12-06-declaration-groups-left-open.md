# CSS declaration groups written out per rule: open items

Date: 2026-12-06
Status: proposed
Origin: the scheduled audit for UI written beside the kit, run on 2026-12-06
over the web kit (`packages/texra/src/ui/`), the desktop renderer, the trace
viewer and the terminal client. It found the same few CSS declarations
written out in each component's rule in spellings that had drifted, and gave
five such groups one owner each (`preservedTextDeclarations`,
`buttonResetDeclarations`, `iconBoxDeclarations` and
`growingTextareaDeclarations` in
`packages/texra/src/ui/styles/controlStyles.ts`, `fillColumnDeclarations` in
`packages/texra/src/ui/styles/commonViewStyles.ts`). This note keeps the sites
that could not take a fragment without a visible change.

## Open

Each is a visible change per site and wants a look in the design harness
(`packages/desktop/design-harness/`) or the running view before it lands.

1. **The desktop's own stylesheets cannot read a fragment.**
   `packages/desktop/src/renderer/styles.css`,
   `packages/desktop/src/renderer/dockStyles.css`,
   `packages/desktop/src/renderer/reviewPane.css` and
   `packages/desktop/src/renderer/desktopShell.css` are plain CSS, so they
   repeat what a Lit rule interpolates: the one-`em` icon square
   (`.desktop-editor-tree-icon`), the preserved text of a log entry
   (`.desktop-log-entry-content`), a `--control-size-s` icon cell, and
   `width: 100%; height: 100%; min-width: 0; min-height: 0` at several rules.
   The kit reaches the light DOM as classes in a `shared` layer
   (`packages/texra/src/ui/styles/documentStyles.ts`), and a desktop rule
   outside any layer beats a layered class: `.desktop-editor-tree-icon` is
   also set to `display: block` by an earlier rule, so moving it onto a kit
   class changes its box.
2. **One rule keeps line breaks without the long-word break.**
   `.banner-content--model pre`
   (`packages/texra/src/ui/styles/markdownStyles.ts`) is `white-space:
   pre-wrap` alone, where the other preserved-text rules now take
   `preservedTextDeclarations`. That fragment's `overflow-wrap: anywhere`
   also shrinks the box's minimum width, so adding it can change how a flex
   row lays out.
3. **A flex column that fills has more than one spelling.** `flex: 1` (a
   zero basis) in `packages/texra/src/ui/progress/progressAppStyles.ts` and
   `packages/texra/src/ui/progress/components/RunConversation.ts`, and
   columns without `min-width: 0` in
   `packages/texra/src/ui/progress/components/SessionDrawer.ts` and
   `packages/texra/src/ui/progress/styles/logStyles.ts`.
   `fillColumnDeclarations` is `flex: 1 1 auto`; whether a zero-basis column
   may take it depends on that column's siblings.

## Checked and left

- **`preservedTextDeclarations` for streamed model text**
  (`.banner-content.banner-content--streaming` in
  `packages/texra/src/ui/progress/styles/logEntryStyles.ts`): it uses
  `overflow-wrap: break-word` on purpose, because a break inside a word is
  more disruptive in text that is read while it grows.
- **A `tabular-nums` or thin-scrollbar fragment**: each is one declaration at
  its sites; a fragment would be as long as what it replaces.
- **`fillColumnDeclarations` for `:host` merged with `.conversation-content`**
  (`packages/texra/src/ui/progress/components/ConversationContent.styles.ts`):
  the host also paints the surface, so one selector list would put that fill
  on the inner box.
- **`ScrollableModalText` for an attached task's transcript in the terminal
  client**: the reader keeps its offset when rows arrive, so a live task
  would stop following its end; it needs a follow-the-end rule as well as one
  owner for the arrow keys.
