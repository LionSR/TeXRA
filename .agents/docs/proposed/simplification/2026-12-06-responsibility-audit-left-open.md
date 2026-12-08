# Responsibility audit: what the 2026-12-06 run left open

Date: 2026-12-06
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `0f62948`. It started from the open items of
`2026-12-05-responsibility-audit-left-open.md` and three read-only
comparisons the earlier runs had not made: the terminal host against
itself (its commands, its chat and its headless output), the app's UI
and controllers against the two windowed hosts and the desktop's three
processes, and the model-facing tools against each other.

The problem the landed findings share: a rule has a named owner, and
some of its callers pass it a subset of the facts or restate it beside
it, so two surfaces answer the same question differently.

Landed in the PR that adds this note, one commit each:

- The plugin trust question shows one set of lines (item 1 of the
  2026-12-05 note): `pluginTrustLines`
  (`packages/texra/src/ui/copy/requestCards.ts`) is read by the headless
  summary, the settings dialog, `texra plugin enable` and the terminal's
  `/plugins`, so the last three now lead with the native-code warning and
  the plugin's folder and digest.
- A desktop command the main process runs is forwarded by its id
  (`packages/desktop/src/shared/desktopCommandSurface.ts`): three action
  methods, three handler rows and three renderer bodies that only posted
  the id go, and `postToMain` takes only the ids main routes.
- `formatResumeCommand` (`packages/cli/src/runtime/resumeCommand.ts`)
  takes the CLI context. Its five callers each passed their own subset
  of an all-optional bag: the exit confirmation row and the headless
  rejection omitted `--cwd`, and only the headless hint repeated
  `--source`.
- The headless approval prompt
  (`packages/cli/src/runtime/approval/approvalPrompts.ts`) sends what
  `REQUEST_ACTIONS` and `declineDecision` send, as the terminal card and
  the progress view do; the adapter's retry special case goes.
- `/model <name>` resolves a typed spelling before the first run and
  after it
  (`packages/cli/src/chat/tui/commands/handlers/modelCommands.ts`).
- `grep` runs ripgrep from the workspace root when the workspace's
  ignore files apply (`packages/harness/src/tools/gitignore.ts`,
  `packages/harness/src/tools/grep.ts`): a run working in a subdirectory
  had root-anchored rules re-anchored there, and one working outside the
  workspace had them applied to another tree. One regression test.
- `memoryFolders` (`packages/harness/src/agent/memory/memoryLayout.ts`)
  is keyed `user` and `project`, where the settings view read it by
  position, and the agent's own programs read `projectMemoryDir`.

## Open

1. **Which files `read_file` attaches and which attachments a model
   receives are decided apart.** `getAttachmentConfig`
   (`packages/harness/src/tools/ReadTool.ts`) attaches office documents,
   and `storedMediaPart`
   (`packages/harness/src/agent/runtime/run/mediaInput.ts`) has no branch
   for them, so the result says the document was attached and the model
   gets a note that it takes none. Audio is the reverse: `read_file`
   decodes it as text, where `storedMediaPart` would deliver it. The
   executions file read
   (`packages/harness/src/tools/ExecutionsTool.ts`) decodes a PDF or an
   image as text. The set belongs beside `storedMediaPart`. It changes
   what a model reads, and whether an office document is extracted or
   refused is a product call.
2. **`grep` and `glob` still differ on hidden files and nested ignore
   files.** `glob` matches names that start with `.`
   (`packages/harness/src/tools/gitignore.ts`); `grep` passes no
   `--hidden`. ripgrep also reads nested `.gitignore`, `.ignore` and
   `.rgignore` files, which `glob` does not. One flag either way; the
   call is which tool is right.
3. **An entry of a run's storage is resolved three ways.**
   `runEntryUnder` (`packages/harness/src/common/storage/storageLayout.ts`)
   refuses a symlink at the entry or an ancestor; the executions read
   (`packages/harness/src/tools/ExecutionsTool.ts`) checks `..` itself and
   follows links; `packages/texra/src/tools/OpenPdfTool.ts` tests
   containment and builds the location by hand. Sending the executions
   read through `runEntryUnder` would refuse the workspace-mirror links
   it follows today, so it needs the call on whether that read may
   follow them. It would also give `runEntryUnder` the second consumer
   item 3 of the 2026-12-05 note asks about.
4. **A call's working root is written at eight sites with three
   fallbacks.** `workingDirectory ?? roots.workspace` appears in
   `packages/harness/src/tools/pathResolution.ts`,
   `packages/harness/src/tools/bash.ts`,
   `packages/harness/src/tools/PluginManagerTool.ts`,
   `packages/harness/src/agent/runtime/loop/toolGuard.ts`,
   `packages/harness/src/agent/runtime/loop/runLoop.ts` (`?? '.'`),
   `packages/harness/src/agent/runtime/loop/hooks.ts` (`?? ''`) and
   `packages/harness/src/controllers/session/sessionOwners.ts`. They
   differ only with no folder open. One field on the tool environment
   would hold it.
5. **Blank rows between transcript entries are decided three ways in the
   terminal.** The scrollback collapses per-kind margins
   (`packages/cli/src/chat/tui/panes/transcriptEntryLayout.ts`); the
   reader and the `/tasks` view separate every pair but prompt-to-tool
   and compact tools
   (`packages/cli/src/chat/tui/state/transcriptLines.ts`);
   `texra tasks attach`
   (`packages/cli/src/runtime/headless/taskAttach.ts`) prints no blank
   row, though its header says it prints as the scrollback does. The
   reader's denser rule is deliberate, so the call is whether it keeps
   it; `tasks attach` can read the layout's margins either way.
6. **A desktop project's name has two owners.** The renderer stores a
   rename in its shell state
   (`packages/desktop/src/shared/desktopShellState.ts`) and overlays it
   on the display (`packages/desktop/src/renderer/main.ts`); the window
   title, notifications, dialogs and the new-task heading read the
   folder name from `projectDisplayOf`
   (`packages/texra/src/shared/session/hostSnapshot.ts`). A renamed
   project is "Thesis" in the rail and `paper-v2` everywhere else. The
   name belongs in main's project records, which moves where it is
   stored. It changes the premise of item 2 of "App, llm and host
   decisions" in `2026-12-04-ownership-left-open.md`.
7. **Two rules guard the desktop's `shell.openExternal`.**
   `isAllowedExternalUrl`
   (`packages/desktop/src/main/desktopNavigationPolicy.ts`) allows four
   hosts over https; the `OPEN_LINK` route
   (`packages/desktop/src/main/desktopWindow.ts`) allows any web
   address. A left click on an arXiv link opens it and a middle click is
   dropped. Which rule holds is a security call.
8. **Whether the desktop window is dark is decided three times.** The
   renderer (`packages/desktop/src/renderer/main.ts`) treats a light
   high-contrast theme as light; `themeIsDark`
   (`packages/texra/src/ui/wa/waColorScheme.ts`) and the Monaco theme
   (`packages/texra/src/ui/monaco/monacoLoader.ts`) treat high contrast
   as dark; main (`packages/desktop/src/main/desktopBrowserWindow.ts`)
   takes the renderer's answer and also computes its own. Not run under
   forced colors here.
9. **What a task is called in `/resume` and `texra history list` is not
   the run's title.** `resumeEntryLabel`
   (`packages/cli/src/chat/tui/forms/ResumeListForm.tsx`) and
   `formatCliHistorySubject` (`packages/cli/src/runtime/historyLabels.ts`)
   prefer an input file's name in two different orders, where `/tasks`,
   `texra tasks list` and the windows read `RunView.title`.
   `history list` is output scripts read.
10. **"This task does not exist here" is five predicates behind one
    message** (`packages/cli/src/commands/resumeRun.ts`,
    `packages/cli/src/chat/chatSessionController.ts`,
    `packages/cli/src/runtime/history.ts`,
    `packages/cli/src/commands/history.ts`). `RunRecords.exists` owns the
    fact; a run that exists without an agent configuration is "not
    found" to a resume and shown by `history show`.
11. **A task id is read two ways.** `texra tasks attach|send|stop`
    (`packages/cli/src/commands/tasks.ts`) take a unique prefix;
    `texra resume`, `history show|delete` and `/resume` require the full
    id (`packages/cli/src/runtime/history.ts`).
12. **`/plugins add` parses `--plugin` itself**
    (`packages/cli/src/chat/tui/commands/registerBuiltins.tsx`), one
    trailing flag by a pattern, where `texra plugin install`
    (`packages/cli/src/commands/plugin.ts`) takes it repeatably with
    `--ref`; the base of a relative source differs too.
13. Items 2 to 7 of the 2026-12-05 note are unchanged.

## Checked and declined

- **One conversion from a plugin review to a trust request.**
  `plugin_manager` builds the request's payload
  (`packages/harness/src/tools/PluginManagerTool.ts`) and
  `PLUGINS_PAGE.trustDetail` (`packages/texra/src/ui/copy/plugins.ts`)
  maps the same six fields for the enable surfaces. Sharing it means a
  new public export for six assignments.
  Landed 2026-12-08 another way, with no export added: the enable builds
  the `PluginTrustRequest` itself and hands it to `confirm`, so
  `PluginReview` and `trustDetail` are gone and neither reader maps it.
- **The device-code sign-in text** (item 7 of the 2026-12-05 note): both
  hosts read `SIGN_IN_PROMPT.deviceCodeSteps`; the terminal passes the
  complete URL because it has no button to carry it.
- **The helper-model signal of the settings view**, the desktop's channel
  lists and its "seen" rule in main against the renderer's: one writer
  or one source each.
- **The child-process environments** stay as
  `.agents/docs/refuted-candidates.json` records them. One thing that
  entry does not cover: the MCP server's secret filter
  (`packages/harness/src/tools/mcp/mcpServer.ts`) passes a project
  `.env` approval policy that `inheritedEnv` withholds from every other
  child. It matters only when the server is itself a harness process.
