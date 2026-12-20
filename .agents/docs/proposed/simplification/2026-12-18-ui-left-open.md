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
2. **The composer chip's skin lives in a component file.**
   `chipTriggerStyles` is exported from
   `packages/texra/src/ui/progress/components/ModelPicker.ts` and read by
   `SessionComposer.ts`, and both build the same trigger options
   (`chip-trigger is-compact`, a `.chip-label` span, a caret). The skin
   belongs in `packages/texra/src/ui/styles/controlStyles.ts` with one
   trigger helper.
3. **The scrolling body of a request card is implemented twice in the
   terminal** (`packages/cli/src/chat/tui/modals/ScrollableModalText.tsx`
   and `ToolEditDiff` in
   `packages/cli/src/chat/tui/modals/ToolEditRequest.tsx`). The text body
   drops its margins while it scrolls and the diff keeps both, so merging
   them moves the diff card's rows; it wants an Ink render at the short
   heights. No frame test pins either.

### Needs a design or wording call

4. **A request card turns compact at three constants, and one comment
   about them is wrong.** `COMPACT_FORM_MAX_ROWS` and
   `COMPACT_CONFIRM_CARD_MAX_ROWS` are 9 and
   `COMPACT_USER_QUESTION_MAX_ROWS` is 10
   (`packages/cli/src/chat/tui/forms/_shared/ListForm.tsx`,
   `packages/cli/src/chat/tui/modals/ConfirmCardState.ts`,
   `packages/cli/src/chat/tui/modals/UserQuestion.tsx`);
   `ConfirmCardState.ts` says every request card turns at the same height.
   One constant changes the question card at exactly ten rows.
   The comment is fixed 2026-12-19; the constants stay open.
5. **`ScrollableModalText` takes two props for one fact.**
   `marginWhenSpacious` and `showScrollHints` are both `!compact` at
   three cards and both `false` at the reader; the bash card alone
   passes `!cwdLine && !compact`. One `compact` prop changes either that
   card or the other two.
6. **A stderr diagnostic has three shapes**: `[channel] message` from
   the sink (`packages/cli/src/runtime/platform/logSinks.ts`),
   `[warn] [cli.x] message` typed at five sites (among them
   `packages/cli/src/runtime/headless/executeCli.ts` and
   `packages/cli/src/chat/tui/panes/StatusBar.tsx`) and `LEVEL message`
   (`packages/cli/src/runtime/headless/cliPresentationHost.ts`). It is
   output a person reads, so one shape is an output decision.
7. **The plugin trust review is drawn twice in the terminal**: the
   request card (`packages/cli/src/chat/tui/modals/PluginTrustRequest.tsx`)
   and the `/plugins` form's own confirmation
   (`packages/cli/src/chat/tui/forms/PluginsListForm.tsx`). Which
   surface owns the question is a design call.
8. **`folder-open` has no table entry and means several things**: open
   a project (`packages/desktop/src/shared/desktopCommandSurface.ts`,
   `packages/texra/src/ui/progress/components/ProjectFinder.ts`,
   `packages/texra/src/ui/settings/settingsNav.ts`), the working
   directory chip
   (`packages/texra/src/ui/progress/components/composerChipMenus.ts`),
   "Add opened files"
   (`packages/texra/src/ui/progress/components/FileSelectGroup.ts`) and
   an expanded folder.
9. **Five path labels in the desktop keep a native `title`**
   (`packages/desktop/src/renderer/editorFileNotice.ts`, `fileTree.ts`,
   `reviewPane.ts`, `dockControls.ts`): each shows what `.truncate` cut
   off, the reason the forked-from chip keeps its own, but a keyboard or
   touch user never sees one.
10. **Four `wa-details` skins sit beside the kit's two**
    (`.panel-collapsible` and `.collapsible-quiet`): `.queued-collapsible`
    (`packages/texra/src/ui/progress/components/QueuedFollowUps.ts`, with
    a brand fill of its own), `wa-details.dispatch`
    (`BackgroundTasksPanel.ts`), `.context`
    (`packages/texra/src/ui/progress/progressAppStyles.ts`) and the
    proposal card's workflow details (`ProposalRequestPanel.ts`).
11. **The project menu's "New task" differs in case from the catalog's
    "New Task"** (`packages/desktop/src/renderer/desktopShell.ts`), which
    the rail's button beside it reads. The menu's text is pinned by
    `packages/desktop/tests/e2e/sessionLifecycle.spec.ts`.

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
