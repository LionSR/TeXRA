# Web UI written beside the kit: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand) and its
Monday and Thursday sweeps of `packages/texra/src/ui`,
`packages/desktop/src/renderer` and `packages/trace-viewer`, with the
terminal (`packages/cli/src/tui`, `packages/cli/src/chat/tui`) as a second
theme. It covers the runs from 2026-11-22 to 2026-12-15 and replaces the
nine daily notes of that name, whose text is in git history. The same
audit's findings on settings rows, icons, pointer-only controls and fixed
sizes are in their own notes and are not repeated here.

## Open

### No decision needed

1. **The queued-messages panel truncates its rows by hand.**
   `packages/cli/src/chat/tui/panes/QueuedFollowUpsPanel.tsx` calls
   `truncateSummaryToWidth` on strings it then paints, at widths that work
   out the padding of the box around them again; Ink's
   `wrap="truncate-end"` uses the same `cli-truncate`. The panel builds its
   rows in a display function its row budget reads, so it is not the
   one-line change the request cards were.
2. **The question card bounds its prompt lines with its own function.**
   `boundedUserQuestionPromptLines`
   (`packages/cli/src/chat/tui/modals/UserQuestion.tsx`) is a second
   version of `boundedScrollableLines`
   (`packages/cli/src/chat/tui/render/scrollBounds.ts`). Its version keeps
   the question and drops the oldest context, which the shared one cannot
   do today.
3. **The desktop's no-project panel builds what `renderEmptyState`
   renders** (`packages/desktop/src/renderer/main.ts`): the icon surface,
   heading and paragraph. It also holds a capabilities list and a primary
   action, which the helper has no slot for;
   `packages/desktop/src/renderer/workbenchController.ts` puts its actions
   beside the empty state, and the panel could do the same and keep only
   the list and its card frame.
4. **The terminal output's focus ring restates the inset ring** under a
   `:has(.xterm-helper-textarea:focus-visible)` selector
   (`packages/texra/src/ui/progress/components/TerminalOutput.ts`). The
   rule belongs in `focusRingStyles` once a second canvas widget needs it.
5. **Five native-button rows sit beside the kit's row.** `.choice` and
   `.level` in `packages/texra/src/ui/progress/components/ModelPicker.ts`,
   `.chips` in `PlanUsageMeters.ts`, `.task-row` in
   `BackgroundTasksPanel.ts`, `.run-chip` in `RunHeader.ts`, `.tab` in
   `RunTab.styles.ts` and `.catalog-row-select` in
   `packages/texra/src/ui/settings/components/shared/SettingsCatalog.styles.ts`
   style a native `<button>` over `buttonResetDeclarations`. Five of the
   seven are rows, and the kit's row is `.btn-ghost.is-row` through
   `renderLabeledActionButton`. The catalog row writes its own button
   because it holds a two-line text block and a badge slot. Moving a row
   changes its height and hover on one host or the other, so each wants a
   look in the design harness (`packages/desktop/design-harness/`) first.

### Needs a design or wording call

6. **A request card's keyed buttons keep a native `title`.** Approve,
   decline and the plan card's goal button state their key and take no
   `id`, so the kit shows a `title`
   (`packages/texra/src/ui/progress/components/BaseRequestPanel.ts` says
   why: a new card focuses the button, and a tooltip shown on focus would
   cover the evidence above it). `wa-tooltip`'s `trigger` takes `hover`, so
   a hover-only tooltip is one option on the anchor; it changes what a
   person sees.
7. **Some icons have a hover-only native `title`**: the model list's key
   and warning marks
   (`packages/texra/src/ui/settings/components/profile/ModelSelectionList.ts`),
   the task row's maker mark (`progress/components/RunTab.ts`) and the green
   check of `renderSetStatusIcon` (`wa/statusIcons.ts`). Each also carries
   `label`, so the words reach assistive technology; a touch screen shows
   none. `renderTooltipAnchor` would make each a tab stop, which the audit
   declined for the neighbouring marks.
8. **The account row's avatar sizes itself** (`wa-avatar { --size: 2rem }`,
   `packages/texra/src/ui/settings/components/profile/SubscriptionAccountRow.ts`).
   It is the kit's only avatar, so a token has no second reader yet.
9. **"Not found" sits beside a red mark** on a missing LaTeX dependency
   (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`): a neutral tag next
   to the danger glyph that already says it. Whether the row needs both is
   a visible call.
10. **The dispatch card's outcome counts have their own words.**
    `dispatchSummary` (`packages/texra/src/ui/copy/nestedRuns.ts`) writes
    "completed", "failed" and "stopped", where a run's status reads
    Completed, Error and Stopped (`RUN_STATUS`,
    `packages/texra/src/ui/copy/runStatus.ts`) and a tool call's Failed.
    Decided on 2026-12-15 and not landed: a failed run's word becomes
    "Failed" in the table, after which `dispatchSummary` reads the table's
    words for all three outcomes. The rename changes what every run row
    and the headless output print.
11. **The settings disclosure toggle keeps its own skin.**
    `renderDisclosureToggle` (`packages/texra/src/ui/wa/settingsSection.ts`,
    read by `ProviderKeyList.ts` and `ModelSelectionList.ts`) is a raw
    `wa-button` classed `.settings-disclosure-toggle`
    (`styles/commonViewStyles.ts`). It already draws the kit's
    `.disclosure-chevron`. What is left is a full-width row holding a
    provider name, counts and a status, where
    `renderLabeledActionButton({ expanded })` is a labeled button with the
    chevron in its `start` slot; moving it restyles the row and wants the
    Models scenes of the design harness side by side.
12. **The reasoning levels are drawn three ways.** The web picker
    (`progress/components/ModelPicker.ts`) writes `role="radio"` buttons in
    a `role="radiogroup"` with no arrow-key movement and no roving tab
    stop; the kit's control for a few visible options is `wa-radio-group`
    with `appearance="button"` (`renderSettingsChoiceRow`), which brings
    both. A model offers up to seven levels, more than the two to four a
    segmented group is meant for, so the row needs a look in the popover's
    20rem. In the terminal, `/model` brackets the chosen level in a line of
    text (`packages/cli/src/chat/tui/forms/ModelListForm.tsx`) and
    `/effort` is a `Select` (`EffortListForm.tsx`). The labels and the
    level in effect have one owner
    (`packages/texra/src/shared/model/modelPicker.ts`); the control does
    not.
13. **The script stage's section label is not the kit's group heading.**
    `.section` in `packages/texra/src/ui/progress/components/ScriptStage.ts`
    is small secondary text over a group of rows; `overlineDeclarations`
    (`styles/commonViewStyles.ts`) would make it uppercase. The terminal
    draws the same sections with `SelectGroupHeading`.
14. **Two settings tabs and the headings under them differ.** The nav
    table (`packages/texra/src/ui/settings/settingsNav.ts`) says "Approval"
    and "Formatting"; the pages say "Approval & safety"
    (`settings/tabs/ApprovalTab.ts`) and "Formatting and review"
    (`settings/tabs/LaTeXTab.ts`). Which name each keeps is a wording call;
    the heading should then read the nav table.
15. **The theme change is heard two ways.** The desktop pushes `setTheme`
    from `packages/desktop/src/renderer/main.ts` through
    `projectWorkbench.ts` to each editor, the review pane and the terminal
    pane; the transcript's `TerminalOutput.ts` subscribes to
    `onWaColorSchemeChange` (`packages/texra/src/ui/wa/waColorScheme.ts`),
    a listener set with its own microtask batching. Monaco needs the theme
    kind (high contrast is not a colour scheme), so the subscription cannot
    replace the push as it stands; one of the two should carry the kind and
    the other go.
16. **The desktop's dialogs read a palette token.**
    `packages/desktop/src/renderer/styles.css` paints both dialogs with
    `--desktop-shadow-lg`, which has no `--wa-*` name; `--wa-shadow-l` is a
    shorter, lighter shadow. Either the bridge gets the larger step or the
    dialogs take `--wa-shadow-l`.
17. **`.btn-primary`'s pressed fill mixes toward `#000000`**
    (`packages/texra/src/ui/styles/controlStyles.ts`), the one colour
    literal in a skin. The mix kept white-on-blue at AA, and no token names
    "darker".
18. **Monaco's context menu and quick input keep their own radius.** They
    take `--menu-border`, `--wa-shadow-m` and the edge highlight as the
    popover and the listbox do, but round with `--border-radius-medium`
    (`packages/texra/src/ui/monaco/monacoStyles.ts`) where the listbox
    uses `--border-radius`.
19. **The unsaved-file dot has two colours.** `unsavedDot`
    (`packages/desktop/src/renderer/paneChrome.ts`) is the text colour on a
    tab and the accent on a file-tree row (`.unsaved-dot` in
    `packages/desktop/src/renderer/styles.css`).

## Checked and left

- **`waIcon(statusGlyph(…))` beside `statusMark`** at about ten sites with
  a fixed, never-running tone: `statusMark` would draw the same element, so
  the change removes nothing.
- **`white-space: pre-wrap` left in** `styles/markdownStyles.ts` (the model
  banner's `pre`; whether it should break long tokens is a visible call),
  `progress/styles/logEntryStyles.ts` (the streaming answer breaks at word
  boundaries on purpose) and the desktop's `styles.css` (light-DOM CSS,
  which cannot interpolate a declaration group).
- **The run header's forked-from chip repeats its text as a `title`**
  (`progress/components/RunHeader.ts`): the chip truncates, so the title
  shows what the box cut off.
- **The tool edit card's Preview PDF menu, the split button and the dock
  tab's context menu** keep their own `wa-dropdown`: a labeled trigger with
  a caret, a split pair and a menu anchored at the pointer are not a menu
  behind an icon button (`renderActionMenu`).
- **The five registered icons no template names** (`arrow-right`,
  `box-archive`, `minus`, `thumbtack`, `thumbtack-slash` in
  `wa/iconNames.ts`): a plugin names its tools' icons from that list
  (`DRAWN_ICONS`), so it is a vocabulary installed plugins may use.
- **Icons inside Web Awesome's own controls** (the filter field's clear
  button, the caret, the check) come from its built-in `system` library,
  not the `default` one the kit replaces, so none is missing.
- **`'Partial entry'` in the desktop's `logsPane.ts`**: only the desktop
  has a logs pane, so the string has one reader.
- **A shared `[hidden]` sheet for the desktop's light DOM**: a few one-line
  rules in `styles.css` and `desktopShell.css`; a shared sheet would be
  longer than they are.
- **The shell's log-level colours onto `tone-*`**: `copy/logLevels.ts` says
  each host colours a level's icon, and the quiet fills stay local either
  way.
- **The trace viewer** restates no kit style or control; its scrubber
  footer reads the tokens and nothing else.
- **`renderBannerFrame` for the danger callouts** in
  `progress/ProgressApp.ts` and the desktop's `editorFileNotice.ts`: they
  are pane notices whose frames differ in size, role and content, and a
  shared callout would take all three as options.
- **One component for the terminal's two top rules**
  (`packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`,
  `packages/cli/src/chat/tui/forms/ModelListForm.tsx`): the first is the
  banner's brand rule above the wordmark, the second a quiet divider that
  wraps its own line. Two roles that share Ink's border props.
- **The prompt gutter in `TextInput.tsx`** (`PROMPT_PREFIX`) equals
  `USER_ENTRY_PREFIX` by value, not by meaning: one is the input's prompt,
  the other a transcript row's mark.
- **`helpText.ts`'s typed `·`** is inside Markdown the help command prints,
  between key bindings, not a list of facts.
- **The picker item's `disabled` beside `disabledReason`**
  (`packages/cli/src/runtime/models/modelAccess.ts`): `Select` reads
  `disabled` on every item; deriving it at the form would add a mapping for
  one boolean.
- **A shared owner for the terminal forms' loading labels**: most are said
  once; the two pairs ("Loading models…", "Loading skills…") name what each
  form loads, and a copy table would be longer than the four strings.
