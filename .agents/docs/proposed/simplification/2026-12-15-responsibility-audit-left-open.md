# Confused or overlapping responsibilities: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
which compares the hosts, the app, the harness and llm for a rule that has
an owner and is decided again at a second site. It covers the runs of
2026-11-15 and of 2026-11-19 to 2026-12-18. This note replaces the daily
notes of that audit, whose text is in git history; each item below was
checked against the tree when the notes were merged, and the ones already
done or whose code is gone were left out.

## Open

Every item is one rule with two or more deciders that give different
answers for some input. Within a topic, the items that need no decision
come first.

### Runs, delegation and the session view

25. **Whether a run counts as running has two answers.** The harness's
    `isLive` (`packages/harness/src/shared/session/sessionView.ts`), which
    every count reads, excludes a held run idle between turns. The app's
    `runSection` (`packages/texra/src/ui/copy/runStatus.ts`)
    files the same run under "Running" with the status word "Idle", and a
    held run before its first activation is counted but listed under
    "Recent". Reading `isLive` would move a conversation between "Running"
    and "Recent" at every turn in the tab strip and the terminal's run
    tree. Decision: whether the section follows the count, or a list
    section is meant to stay put across turns.
26. **The rail's unseen mark reads an outcome only** (`isRunUnseen`,
    `packages/texra/src/shared/session/surface.ts`), so a conversation that
    answered and waits is announced but not marked. Decide whether the mark
    follows the attention rule.

### Models, plans, credentials and cost

28. **The list of models a person can enable is ordered twice**
    (`packages/cli/src/chat/tui/forms/EnabledModelsForm.tsx`,
    `packages/texra/src/controllers/settingsView/modelSelection.ts`), over
    the one catalog, with two sort orders.
29. **A billing route's name has three writers.** In
    `packages/texra/src/ui/copy/modelAccess.ts`, `PLAN_NAMES` reads a coding
    plan's preference title ("Kimi Code subscription") and `usageRouteBadge`
    its display name ("Kimi Code"), and the badge writes the ChatGPT
    subscription's label as a literal. `cliModelStatus`
    (`packages/cli/src/runtime/models/modelAccess.ts`) lower-cases every
    label, so `texra models list` prints "chatgpt subscription". One name
    per route means choosing between the two Kimi names, and the
    tab-separated `models list` column is read by scripts.
30. **Plan and key preference status is worded three ways.**
    `packages/cli/src/runtime/models/modelAccessRoute.ts` ("On · sign in
    required"), `formatModelPreferenceLine` in
    `packages/cli/src/chat/tui/apiStatus.ts` ("preferred · sign in
    required", and it drops a route that is off and has no key), and
    `packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`.
    So `/login` and `/login status` word one preference two ways. This is a
    copy decision.
31. **`texra setup` and the GUI's setup assistant start the same agent
    differently.** The GUI (`packages/texra/src/controllers/session/openGuiWindow.ts`) picks a
    setup model and sends a first instruction; the terminal
    (`packages/cli/src/chat/tui/runChatTui.tsx`) uses the chat default and
    sends none.

### Plugins, skills, hooks and child processes

46. **`texra plugin list` names a plugin and its contents by hand**
    (`formatPluginList`, `packages/cli/src/commands/plugin.ts`) beside
    `pluginRowName` and `pluginRowSummary`
    (`packages/texra/src/ui/copy/plugins.ts`), which the GUI and `/plugins`
    read. It shows zero counts and other nouns. Scripts may read its text.

### The terminal

48. **The terminal says an unreachable service twice.** `linkCliService`
    (`packages/cli/src/runtime/platform/cliService.ts`) prefixes the link's
    reason, prints it and fails with the prefixed text;
    `packages/cli/src/commands/resumeRun.ts` and
    `packages/cli/src/chat/tui/runChatTui.tsx` then wrap that in
    `runsHereOnlyMessage`. Some of the link's reasons are whole sentences
    and some are fragments
    (`packages/texra/src/controllers/server/client.ts`), so the reasons want
    one form before the prefix goes. `resumeRun`, the TUI and
    `openProjectSession` also show the banner for a `none` failure, which
    the link documents as nothing to say.
49. **The `texra` program name is hard-coded in runtime hints**
    (`packages/cli/src/commands/tasks.ts`,
    `packages/cli/src/runtime/platform/cliService.ts`,
    `packages/cli/src/runtime/platform/cliConfig.ts`,
    `packages/cli/src/commands/doctor.ts`,
    `packages/cli/src/commands/models.ts`,
    `packages/cli/src/chat/tui/commands/handlers/modelCommands.ts`).
    `taskCommand` names the program the user ran; these hints do not. It
    matters only under the development build's other name.
50. **`texra models show` matches a name before the owner does**
    (`packages/cli/src/commands/models.ts`,
    `packages/cli/src/runtime/platform/cliConfig.ts`): the same two steps,
    and no input was found on which they differ.
51. **The terminal title decides session activity itself.**
    `packages/cli/src/chat/tui/terminalTitle.ts` counts this terminal's
    root runs and a launch in flight. `sessionActivity`
    (`packages/harness/src/shared/session/sessionView.ts`) counts every run
    in the view. In service mode the view also holds other terminals' runs
    and the terminal's own scope is deliberate, so the fix is a scoped form
    of the owner, not a swap.
52. **The chat's model after a resume or a fallback is reported wrongly.**
    A `/resume` inside a chat adopts the stored run's model as `history`
    (`packages/cli/src/chat/chatSessionController.ts`); a model that can no
    longer run is said nothing about until the turn fails. At startup,
    `packages/cli/src/chat/tui/runChatTui.tsx` reports the first
    candidate's reason as the model source even when
    `selectCliRunnableModel` fell back to another, because that function
    returns the model and a notice, not the reason the choice ended on.
53. **Model-written text is stripped of control sequences per print site.**
    `safeTerminalText` (`packages/cli/src/runtime/terminal/terminalText.ts`)
    has dozens of callers, and the TUI's agent list, tasks form, resume
    form (`packages/cli/src/chat/tui/forms/ResumeListForm.tsx`), status bar
    and `runProgressRenderer` paint labels raw. Ink drops OSC sequences in
    rendered text, which is why the forms were left. The choice is between
    stripping once where the session view writes the text and stripping at
    the TUI's row primitive.
54. **`/status` says the effort twice** when a selection names one: in the
    `model:` line and the `reasoning:` line beside it
    (`packages/cli/src/chat/tui/sessionStatus.ts`). Which line stays is a
    copy decision.
55. **Whether a command may prompt is decided per command.**
    `packages/cli/src/commands/clone.ts` requires an interactive mode and
    text output, `packages/cli/src/runtime/pruneStorage.ts` the mode alone,
    `packages/cli/src/runtime/platform/updateChecker.ts` its own terminal
    test. The call: whether a non-text output format forbids a prompt.
56. **The reader and `/tasks` keep a denser blank-row rule**
    (`packages/cli/src/chat/tui/state/transcriptLines.ts`) than the
    scrollback's per-kind margins
    (`packages/cli/src/chat/tui/panes/transcriptEntryLayout.ts`). The
    denser rule is deliberate; whether it stays is a design call.
57. **`history delete <prefix>` deletes by a unique prefix**, as every
    other id argument reads one. If a deletion should require the full id,
    `runHistoryDelete` (`packages/cli/src/commands/history.ts`) is the one
    place to say so.
58. **`texra history list`'s JSON entry carries `inputBasename` and
    `description`** (`packages/cli/src/runtime/history.ts`), which no
    surface reads now that rows are titled by `title`. Scripts read that
    output (`docs/guide/texra-cli.md`), so dropping them is a contract
    change.
59. **A silenced instruction notice still prints in the terminal.**
    `packages/texra/src/controllers/session/windowNotices.ts` checks the
    global `instruction.<key>` flag; the CLI's two handlers
    (`packages/cli/src/runtime/headless/cliPresentationHost.ts`,
    `packages/cli/src/chat/tui/state/subscribeApprovals.ts`) do not.
    Whether the terminal honours a choice made in a window is a product
    call.
60. **`texra run --input <dir>` lists LaTeX files by its own rule**
    (`packages/texra/src/controllers/session/taskFiles.ts`): it now skips
    the directories every listing skips (`build/`, `node_modules/`) and
    takes an extension in any case, but `workspaceFiles`
    (`packages/texra/src/common/files/workspaceFileListing.ts`) is the
    owner. The call: which further set it skips for an input, the launch
    form's (`figures/`, `draft/`, the keyword list) or the bulk
    operations', which also skip `notes/`.

### The windowed hosts and the trace viewer

63. **The desktop renderer guesses the platform** from `navigator.platform`
    (`packages/desktop/src/renderer/main.ts`) while the main process reads
    `process.platform` for the same accelerator glyphs. The preload can
    pass the main process's answer; that needs a new member on the preload
    bridge and a value for the design harness, which has no preload.
64. **A file the settings view opens lands in another kind of tab** than
    one the window opens, in the extension:
    `packages/extension/src/settingsView/SettingsViewProvider.ts` opens a
    pinned text editor, while `openFile`
    (`packages/extension/src/progressView/openFile.ts`) runs `vscode.open`.
    On the extension, "open a folder" reveals it in its parent; on the
    desktop it opens the folder. Which one is meant is a product call.
65. **A fatal error is headlined three ways.** The extension
    (`packages/extension/src/frontend/system/unhandledRejectionSurface.ts`),
    the desktop (`packages/desktop/src/main/fatalStartupError.ts`) and the
    CLI (`formatCrashReportLine`,
    `packages/cli/src/runtime/platform/cliContext.ts`) share the detail,
    not the headline, and what each does next differs (rethrow to Node,
    quit the app). Only the CLI links the issue tracker. This is a copy
    decision.
66. **Whether the desktop window is dark is decided three times.** The
    renderer (`packages/desktop/src/renderer/main.ts`) treats a light
    high-contrast theme as light; `themeIsDark`
    (`packages/texra/src/ui/wa/waColorScheme.ts`) and the Monaco theme
    (`packages/texra/src/ui/monaco/monacoLoader.ts`) treat high contrast as
    dark; main (`packages/desktop/src/main/desktopBrowserWindow.ts`) takes
    the renderer's answer and also computes its own. Not run under forced
    colors.
67. **No screenshot covers the plan usage card.**
    `packages/desktop/tests/e2e/screenshots.spec.ts` shoots the
    subscription section; the usage card itself (`subscription-usage-row`,
    on a coding plan's key row) is in no screenshot.
