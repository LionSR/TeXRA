# The UI and CLI after the 2026-12-18 sweep: what is left

Date: 2026-12-18
Status: proposed
Origin: the Friday scheduled audit for UI written beside the kit (web
components, the desktop's light DOM, the Ink terminal). It read the three
areas against the notes of the earlier sweeps and landed what needed no
decision: the host palettes stop restating the default theme's tokens, the
desktop's sheets lose their dead rules and physical sides, a bordered
panel's content width has one owner in the terminal, four web components
adopt the sheets of the kit helpers they call, and the settings toggle row
hands its caller the new state. This note keeps what it found and did not
change.

## Open

### No decision needed

1. **A dock pane's host carries two classes for its kind.** The workbench
   gives every host `shell-dock-surface shell-dock-<kind>`
   (`packages/desktop/src/renderer/workbenchController.ts`) and the mount
   adds `shell-conversation` or `shell-files`
   (`packages/desktop/src/renderer/projectWorkbench.ts`), whose rules in
   `packages/desktop/src/renderer/desktopShell.css` repeat the size and
   background of `.shell-dock-surface`
   (`packages/desktop/src/renderer/dockStyles.css`) and set a `display`
   that the later sheet overrides. Moving the container name and the
   padding onto the kind classes drops both `classList.add` calls; the
   e2e screenshot test and the design harness select `.shell-conversation`,
   so the change wants a devtools check of which `display` wins today.
2. **The desktop's three overlay dialogs are built with
   `document.createElement`** (`packages/desktop/src/renderer/overlayDialog.ts`,
   `discardDialog.ts`, `promptOverlay.ts` beside it), which is why
   `renderElement` exists. It returns only the first element of a
   template, so a button with an `id` loses its tooltip. One Lit template
   per dialog removes the helper.
   Landed 2026-12-19 (each dialog renders its action buttons into its
   actions row with Lit's `render`, so every node a template makes is
   kept; `renderElement` is gone).
3. **The icon-size rules of the log viewer and the file tree are stated
   twice** (`packages/desktop/src/renderer/styles.css`):
   `.desktop-editor-tree-icon` is in a shared group and again alone, with
   the second overriding four of the group's six declarations, and the
   log entry's level icon is sized by the group and by its own rule. Each
   merge wants a look at the two panes.
   Landed 2026-12-19 (both leave the shared group; each icon's own rule
   states what the group gave it and it did not override, so the computed
   styles are unchanged).
4. **`.quiet { captionDeclarations }` is defined in three components**
   (`packages/texra/src/ui/progress/components/ProjectFinder.ts`,
   `WelcomePage.ts`, `PlanUsageMeters.ts`). A `.caption` class in
   `packages/texra/src/ui/styles/commonViewStyles.ts` would replace them,
   but the class would then come before each component's own rules, and
   three of the elements carry a second class (`row`, `row-text`,
   `window-reset`), so the order of the two needs checking per site.
   Landed 2026-12-19 (`.caption` in `commonViewStyles`; checked per site:
   none of `row`, `row-text`, `window-reset` or the rules around the
   elements sets a size or a colour, so the earlier sheet changes nothing).
5. **The composer chip's skin lives in a component file.**
   `chipTriggerStyles` is exported from
   `packages/texra/src/ui/progress/components/ModelPicker.ts` and read by
   `SessionComposer.ts`, and both build the same trigger options
   (`chip-trigger is-compact`, a `.chip-label` span, a caret). The skin
   belongs in `packages/texra/src/ui/styles/controlStyles.ts` with one
   trigger helper.
6. **The small-icon square is written out four times**
   (`flex: 0 0 var(--font-size-icon-sm)` with the same width and height in
   `packages/texra/src/ui/progress/components/UsagePanel.ts`,
   `packages/texra/src/ui/styles/messageHeaderStyles.ts` and twice in
   `packages/texra/src/ui/styles/controlStyles.ts`), beside
   `iconBoxDeclarations`, the 1em square.
   Landed 2026-12-19 (`smallIconBoxDeclarations` in `controlStyles.ts`,
   read by the four rules).
7. **The scrolling body of a request card is implemented twice in the
   terminal** (`packages/cli/src/chat/tui/modals/ScrollableModalText.tsx`
   and `ToolEditDiff` in
   `packages/cli/src/chat/tui/modals/ToolEditRequest.tsx`). The text body
   drops its margins while it scrolls and the diff keeps both, so merging
   them moves the diff card's rows; it wants an Ink render at the short
   heights. No frame test pins either.
8. **The model-access status words are typed in two terminal files**
   ("sign in required", "key configured", "key required" and the
   "Otherwise:" line in `packages/cli/src/runtime/models/modelAccessRoute.ts`
   and `packages/cli/src/chat/tui/apiStatus.ts`, the last also in
   `packages/cli/src/chat/tui/forms/AccountAccessForm.tsx`).
   Landed 2026-12-19 (`PLAN_SETUP` and `OTHERWISE_OWN_API_KEYS` in
   `packages/texra/src/ui/copy/modelAccess.ts`).

### Needs a design or wording call

9. **A request card turns compact at three constants, and one comment
   about them is wrong.** `COMPACT_FORM_MAX_ROWS` and
   `COMPACT_CONFIRM_CARD_MAX_ROWS` are 9 and
   `COMPACT_USER_QUESTION_MAX_ROWS` is 10
   (`packages/cli/src/chat/tui/forms/_shared/ListForm.tsx`,
   `packages/cli/src/chat/tui/modals/ConfirmCardState.ts`,
   `packages/cli/src/chat/tui/modals/UserQuestion.tsx`);
   `ConfirmCardState.ts` says every request card turns at the same height.
   One constant changes the question card at exactly ten rows.
   The comment is fixed 2026-12-19; the constants stay open (entry 4 of
   `2026-12-19-one-interaction-left-open.md`).
10. **`ScrollableModalText` takes two props for one fact.**
    `marginWhenSpacious` and `showScrollHints` are both `!compact` at
    three cards and both `false` at the reader; the bash card alone
    passes `!cwdLine && !compact`. One `compact` prop changes either that
    card or the other two.
11. **The edit card's diff is narrower than its body by a private
    constant** (`EDIT_DIFF_PADDING` in
    `packages/cli/src/chat/tui/modals/ToolEditRequest.tsx`), with no
    comment saying why; reading the card's body width widens the bands.
12. **A stderr diagnostic has three shapes**: `[channel] message` from
    the sink (`packages/cli/src/runtime/platform/logSinks.ts`),
    `[warn] [cli.x] message` typed at five sites (among them
    `packages/cli/src/runtime/headless/executeCli.ts` and
    `packages/cli/src/chat/tui/panes/StatusBar.tsx`) and `LEVEL message`
    (`packages/cli/src/runtime/headless/cliPresentationHost.ts`). It is
    output a person reads, so one shape is an output decision.
13. **The plugin trust review is drawn twice in the terminal**: the
    request card (`packages/cli/src/chat/tui/modals/PluginTrustRequest.tsx`)
    and the `/plugins` form's own confirmation
    (`packages/cli/src/chat/tui/forms/PluginsListForm.tsx`). Which
    surface owns the question is a design call.
14. **The Files pane's empty state does not draw the view's icon.**
    `packages/desktop/src/renderer/fileTree.ts` writes `folder-open`
    where the Logs and Review panes read `WORKBENCH_KIND_META`
    (`folder-tree`); the comment beside it names a "Project" label the
    shell no longer has.
    Landed 2026-12-19 (the empty pane reads `WORKBENCH_KIND_META.files`
    and takes the `h3` the Logs and Review panes take).
15. **`folder-open` has no table entry and means several things**: open
    a project (`packages/desktop/src/shared/desktopCommandSurface.ts`,
    `packages/texra/src/ui/progress/components/ProjectFinder.ts`,
    `packages/texra/src/ui/settings/settingsNav.ts`), the working
    directory chip
    (`packages/texra/src/ui/progress/components/composerChipMenus.ts`),
    "Add opened files"
    (`packages/texra/src/ui/progress/components/FileSelectGroup.ts`) and
    an expanded folder.
16. **Five path labels in the desktop keep a native `title`**
    (`packages/desktop/src/renderer/editorFileNotice.ts`, `fileTree.ts`,
    `reviewPane.ts`, `dockControls.ts`): each shows what `.truncate` cut
    off, the reason the forked-from chip keeps its own, but a keyboard or
    touch user never sees one.
17. **Installing a VS Code extension and the setup guide are built
    twice with different words and skins.** "Install" as a secondary
    button and "Setup guide" in a filled box
    (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`) beside "Install
    extension" as the primary button and "Set up <name>" in plain text
    (`packages/texra/src/ui/settings/components/plugins/PluginCard.ts`).
    Landed 2026-12-19 for the words: the dependency card reads
    `PLUGINS_PAGE.installExtension` and `PLUGINS_PAGE.setUp(name)`. The
    emphasis stays per surface: a plugin card's install is its setup's
    first action, a dependency card's sits beside install commands drawn
    secondary.
18. **Four `wa-details` skins sit beside the kit's two**
    (`.panel-collapsible` and `.collapsible-quiet`): `.queued-collapsible`
    (`packages/texra/src/ui/progress/components/QueuedFollowUps.ts`, with
    a brand fill of its own), `wa-details.dispatch`
    (`BackgroundTasksPanel.ts`), `.context`
    (`packages/texra/src/ui/progress/progressAppStyles.ts`) and the
    proposal card's workflow details (`ProposalRequestPanel.ts`).
19. **A text link that opens a web page draws the open-outside icon at
    one site and not the other**
    (`packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`
    against `renderProviderLink` in `ProviderKeyList.ts`).
    Decided 2026-12-19, no change: the provider link is a link inside a
    setting's sentence, the usage link a line of its own; an icon in the
    middle of a sentence would break it.
20. **Some desktop buttons type a catalogued command's name.** "Save"
    beside `desktopCommandIcon(SAVE_FILE)`
    (`packages/desktop/src/renderer/projectWorkbench.ts`) and "Settings"
    at three sites; the project menu's "New task" differs in case from
    the catalog's "New Task" the button beside it reads.
    Landed 2026-12-19 for Save, the rail's and the web shell's Settings,
    and the empty rail's open-folder row (now the catalog's "Open Project
    Folder"). The project menu's "New task" is pinned by
    `packages/desktop/tests/e2e/sessionLifecycle.spec.ts`, which PR #15719
    holds (entry 2 of `2026-12-19-one-interaction-left-open.md`).

## Checked and left

- **The desktop shell's sheet reads the `--wa-*` bridge for its seams and
  surfaces** (`--wa-color-surface-border`, `--wa-color-surface-lowered` in
  `desktopShell.css`) where `styles.css` reads `--color-border` and
  `--color-bg-secondary`. They resolve to the same values and the rule is
  only that no component reads a palette token; twelve renames remove
  nothing.
- **A kit component for "one `Text` per display line"** in the terminal:
  the four sites differ in what dims and what boxes a line, and the shared
  part is `line || ' '`.
- **The arrow characters in single-key hints** (`'↓'`, `'Ctrl-R / ↑'`)
  beside `UP_DOWN_KEYS` and `LEFT_RIGHT_KEYS`: those constants are pairs.
- **The trace viewer's in-memory view store** beside `createWebviewStorage`:
  six lines against a host object that would be as long.
- **The extension's view titles typed at the panel and in its HTML**:
  two files per view, one of them a static page.
