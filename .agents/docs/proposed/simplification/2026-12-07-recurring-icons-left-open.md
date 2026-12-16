# Icons that mean more than one thing: open items

Date: 2026-12-07
Status: proposed
Origin: the scheduled audit for UI written beside the kit, run of
2026-12-07, which gave the icon literals a second site restated an entry in
`ACTION_ICON` (`packages/texra/src/ui/copy/actionIcons.ts`). This note
keeps what that run left open; the rest of its text is in git history.

## Open

Each item changes something a person sees, so each is the owner's call.

1. **`code-branch` means three things.** A fork (`ACTION_ICON.fork`), a
   worktree's folder
   (`packages/texra/src/ui/progress/components/WorktreeChip.ts`, the
   desktop's Git settings command) and "Your message goes to …" above a
   child run's composer
   (`packages/texra/src/ui/progress/components/SessionComposer.ts`). The
   last is neither a fork nor a branch; `reply` or the run's own kind icon
   would say where the message goes.
2. **"Open key guide" opens a web page with the guide icon**
   (`packages/texra/src/ui/progress/components/SessionBanners.ts`), as
   "Install guide" does (`DependencyBanner.ts`); the design system gives
   what leaves TeXRA the open-outside icon. Either the guide icon is the
   exception for documentation or these two take
   `ACTION_ICON.openExternal`.
3. **`file-circle-plus` is four things**: the composer's Attach, the
   "Documents and attachments" summary
   (`packages/texra/src/ui/progress/ProgressApp.ts`), "Create sample
   project" (`packages/texra/src/ui/copy/onboarding.ts`) and the "No LaTeX
   files yet" row. Only the first is an attach action, so the table has no
   entry for it.

## Checked and left

- **An `install` entry** for the two `cloud-arrow-down` buttons: whether
  install and import share one icon is still undecided, and an entry would
  decide it.
- **The settings pages' section headings** (`shield` on Approval and on
  Privacy, `server` on the model list): a heading's icon is its section's;
  the nav table owns only the page's.
- **`table-columns` on the sidebar toggle and on an empty dock pane**: two
  different things that both happen to be columns.
- **The extension's codicons**
  (`packages/extension/src/commandManifest.ts`): inside the editor a
  command draws the editor's own icon set, one per command, in one table.
