# Action icons: open items

Date: 2026-12-03
Status: proposed
Origin: the scheduled audit for UI written beside the kit, run of
2026-12-03, which gave a recurring action's icon one table (`ACTION_ICON`,
`packages/texra/src/ui/copy/actionIcons.ts`) and had a desktop button that
runs a command read the command's icon (`desktopCommandIcon`,
`packages/desktop/src/shared/desktopCommandSurface.ts`). This note keeps
what that run left open; the rest of its text is in git history.

## Open

Each item is a choice of icon a person sees, so each is the owner's call.

1. **"Clear all … files" draws `trash`**
   (`packages/texra/src/ui/progress/components/FileSelectGroup.ts`). It
   empties a selection and deletes nothing stored, which the design system
   gives `xmark`; the row beside it already removes one file with `xmark`,
   so the header button would need a different mark or a label to read as
   "all".
2. **The dock's "Pane actions" menu opens from `plus`**
   (`packages/desktop/src/renderer/dockControls.ts`). Its first entries add
   a tab, the rest split, maximize and close the pane. It is either an add
   menu that also holds pane actions or an overflow menu
   (`ACTION_ICON.more`) that also adds.
3. **Install and import have two icons.** Installing a plugin's extension,
   installing a LaTeX dependency and "Import Overleaf" draw
   `cloud-arrow-down`; "Import arXiv" draws `download`
   (`packages/texra/src/ui/copy/onboarding.ts`). The usage panel also
   draws `cloud-arrow-down` for cached input tokens.
4. **`rocket` starts two different things**: a plan's "work toward the
   goal" action
   (`packages/texra/src/ui/progress/components/PlanApprovalRequestPanel.ts`)
   and the setup assistant
   (`packages/texra/src/ui/progress/components/WelcomePage.ts`).
5. **A conversation has three icons.** The desktop's Agent tab is `comment`
   (`packages/desktop/src/shared/desktopShellState.ts`), a chat run's
   decorator `screwdriver-wrench`
   (`packages/texra/src/ui/progress/components/RunTab.ts`), and `comments`
   is the welcome page's chat row, a script stage's "talk to the agent" and
   the usage panel's reasoning tokens.
6. **A request's decline button draws `xmark`**
   (`packages/texra/src/ui/progress/components/BaseRequestPanel.ts`) and a
   proposal's Edit `pencil` (`ProposalRequestPanel.ts`). Neither is the
   table's dismiss or rename, so both still name their icon.
7. **The projects heading's `plus` and the empty rail's "Open a project"
   run one command** (`packages/desktop/src/renderer/desktopShell.ts`). The
   row reads the command's icon; the heading keeps the add icon, as the
   heading of a list that grows.

## Checked and left

- **Reading `ACTION_ICON` for the settings nav's General page** (`gear` in
  `packages/texra/src/ui/settings/settingsNav.ts`): the page's icon is the
  nav table's fact; that it matches the Settings button is not a rule.
- **A terminal counterpart**: the terminal draws no action icons; its
  marks are `packages/cli/src/tui/ui/glyphs.ts` and its status marks read
  the tone table already.
