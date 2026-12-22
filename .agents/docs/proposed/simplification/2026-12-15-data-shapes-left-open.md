# Data shapes the daily audit verified and did not land: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled data-structure audit, which each morning runs three
read-only scans (the harness and llm, the app, the four hosts) for a fact
stated twice, one state spelled as several fields, and fields no code reads,
lands what fits a PR and records the rest. This note covers its runs from
2026-11-18 to 2026-12-15 and replaces the daily notes, whose text is in git
history. Every item below was checked against `main` at `825b3ab`: its files
and symbols exist, and no later run took it. Later runs dropped the items
that landed or that an older note holds, so the numbers are not stable.

## Open

### Waits on a decision: app wire shapes and product behavior

19. **A declined request takes a note on the web and not always in the
    terminal.** Not a shape. The web request card always offers a note on a
    decline (`packages/texra/src/ui/progress/components/BaseRequestPanel.ts`),
    while the terminal offers one only where the kind declines with a note
    the agent reads (`packages/cli/src/chat/tui/modals/ConfirmCardState.ts`):
    a question's Skip takes a note on the web and none in the terminal.

### Small, or not clearly simpler

Each was verified and is a few lines; take one with other work in its file.

26. **`processFacts` passes through five holders.**
    `packages/cli/src/chat/tui/panes/staticTranscriptRing.ts`: the chat's
    `cwd` and `version` go from `chatScrollback` into every
    `advanceScrollback` input and onto the header item, and
    `packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`
    supplies them and reads them back off the item. The component could
    read them from the scrollback it holds, about eight lines. The header's
    byte estimate counts the two strings.
27. **`RunChatInit` is one choice in three optional fields.**
    `packages/cli/src/chat/tui/runChatTui.tsx`: `setup`, `modelOverride`
    and `initialResume`, of which each producer sets exactly one. A union
    on `kind` states the rule in the type and deletes no reader branch.
28. **`TextInputDisplayRow.breakKind` has a value no reader tells apart.**
    `packages/cli/src/chat/tui/input/textInputDisplay.ts`: `'soft' | 'hard'
    | 'end'`, of which the readers test `'soft'` alone. A `soft: boolean`
    says the same; no line comes out.
29. **The brand icon names are written twice.** The `brand-*` names in
    `ICON_NAMES` (`packages/texra/src/ui/wa/iconNames.ts`) repeat the keys
    of `MAKER_MARKS` (`packages/texra/src/ui/wa/makerMarks.ts`), held in
    step by a `satisfies`. The names file is the light one that code
    without artwork imports, so deriving the names would pull the paths
    into it. The resolver's two maps
    (`packages/texra/src/ui/wa/webAwesomeIcons.ts`) could be one map of
    rendered SVG, built for every icon at load instead of on demand.
30. **The settings tabs' `section` defaults are always overwritten.**
    `ModelsTab`, `AgentsTab` and `LaTeXTab`
    (`packages/texra/src/ui/settings/tabs/ModelsTab.ts` and its siblings)
    restate the first entry of `SETTINGS_PAGE_SECTIONS`, and
    `packages/texra/src/ui/settings/SettingsApp.ts` always sets the
    property. A property with no default needs a definite-assignment `!`.
31. **`EditorFileEntry` restates a wire element.**
    `packages/desktop/src/renderer/editorTree.ts` restates the `entries`
    element of `packages/texra/src/shared/session/sessionFrames.ts` and
    turns `isDirectory` into a `kind`.
32. **Two CLI key types restate Ink's `Key` by hand.** `ReturnKeyInput`
    (`packages/cli/src/tui/inputKeys.ts`) and `TextInputKey`
    (`packages/cli/src/chat/tui/input/textInputBindings.ts`).
33. **`renderSettingsBanner`'s `className` and `variant` have one caller
    and one value each.** `packages/texra/src/ui/wa/settingsBanner.ts`. The
    helper is in the UI kit, so whether it keeps the two knobs or moves
    into its one tab is a kit decision.
34. **`Placement.openForm?: 'skills'` is a one-value literal the reader
    names again.** `packages/texra/src/shared/settings/settingSurfaces.ts`:
    the CLI's config form tests it for truth and then names `'skills'`
    itself (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`).
35. **The `/tasks` form keeps three collections per request id with three
    lifetimes.** `packages/cli/src/chat/tui/forms/TasksForm.tsx`: `decided`
    (never pruned), `previews` (pruned to the open requests) and the
    `asked` ref (never pruned). One map of `{ decided, preview? }` pruned
    by the existing effect says "asked" as "an entry exists"; about ten
    lines, and the fetch-once rule of a tool edit's preview needs a run in
    the terminal.
