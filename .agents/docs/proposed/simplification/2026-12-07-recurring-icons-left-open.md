# Icons a second site restated: what the 2026-12-07 audit left open

Date: 2026-12-07
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). No UI
merged since the 2026-12-06 audit. A scan of the web kit
(`packages/texra/src/ui/`, the desktop renderer, the trace viewer), the
extension host and the terminal client (`packages/cli/src/`) found no custom
SVG, colour literal, inline style, raw `wa-button`, native control or
terminal glyph, colour or border that the earlier notes do not name. What
it found is the icon literals the 2026-12-03 table did not reach: thirty
sites that name an icon another site already owns. The PR that adds this
note gives fork, an API key, a guide, sign in and run-in-a-terminal an entry
in `ACTION_ICON` (`packages/texra/src/ui/copy/actionIcons.ts`), read by the
22 buttons, headings and marks that spelled them; has the three desktop
commands that open a view, and the review and logs views' empty states, read
the view's icon from `WORKBENCH_KIND_META`
(`packages/desktop/src/shared/desktopShellState.ts`); and has the "open a
project" panel and the project switcher's rows read their command's icon.
No icon a person sees changes. The open entries of
`.agents/docs/proposed/simplification/2026-12-06-declaration-groups-left-open.md`
and the notes it names still stand.

## Open

Each entry changes something a person sees, so each is the owner's call.

1. **`code-branch` still means three things.** A fork
   (`ACTION_ICON.fork`), a worktree's folder
   (`progress/components/WorktreeChip.ts`, the desktop's Git settings
   command) and "Your message goes to …" above a child run's composer
   (`progress/components/SessionComposer.ts`). The last is neither a fork
   nor a branch; `reply` or the run's own kind icon would say where the
   message goes.
2. **An icon-only button states its tooltip beside the same label at 21
   sites** (`label: x, tooltip: x`), nine icon buttons name no
   tooltip (some have no `id` to anchor one), and the rest word one
   differently. `renderIconActionButton`
   (`wa/actionButtons.ts`) could show the label as the hint whenever the
   button has an `id`, which deletes the 21 lines and gives some of the nine a
   tooltip they do not have today.
3. **"Open key guide" opens a web page with the guide icon**
   (`progress/components/SessionBanners.ts`), as "Install guide" does
   (`DependencyBanner.ts`); the design system gives what leaves TeXRA the
   open-outside icon. Either the guide icon is the exception for
   documentation or these two take `ACTION_ICON.openExternal`.
4. **`file-circle-plus` is four things**: the composer's Attach, the
   "Documents and attachments" summary, "Create sample project" and the
   "No LaTeX files yet" row. Only the first is an attach action, so the
   table has no entry for it.
5. **The task list's icon is written twice** (`list-ul`: the Tasks button
   in `progress/ProgressApp.ts` and the empty list in
   `progress/components/RunTabs.ts`). Its owner would be the list's copy
   (`EMPTY_TASK_LIST`, `copy/nestedRuns.ts`), which holds only words today.

## Checked and declined

- **An `install` entry** for the two `cloud-arrow-down` buttons. Entry 3 of
  `.agents/docs/proposed/simplification/2026-12-03-action-icons-left-open.md`
  (install and import draw two icons) is still undecided, and an entry would
  decide it.
- **The settings pages' section headings** (`shield` on Approval and on
  Privacy, `server` on the model list). A heading's icon is its section's;
  the nav table owns only the page's.
- **`table-columns` on the sidebar toggle and on an empty dock pane.** Two
  different things that both happen to be columns.
- **The extension's codicons** (`packages/extension/src/commandManifest.ts`).
  Inside the editor a command draws the editor's own icon set, one per
  command, in one table.
- **A terminal counterpart.** `<Text dimColor>` and Ink's `wrap` are the
  framework's own props; the terminal names no glyph, colour or border
  outside `packages/cli/src/tui/ui/`.
