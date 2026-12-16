# The app outside `ui/`: open items

Date: 2026-12-12
Status: proposed
Origin: the Saturday sweep of `packages/texra/src` outside `ui/` (the
session and settings controllers, shared state, LaTeX, the Lean tools and
the agent plugins), each scan checked against
`.agents/docs/refuted-candidates.json`. It covers the runs of 2026-11-28,
2026-12-05 and 2026-12-12 and replaces the three daily notes of that name,
whose text is in git history.

## Open

### No decision needed

1. **`TEXRA_SETTINGS.settingsViewRow` repeats `settingsViewByKey`'s check
   and throws a plain `Error`**
   (`packages/texra/src/shared/settings/texraSettings.ts`). Its readers are
   render code under `packages/texra/src/ui/settings/`, where a missing row
   is a defect; it goes when a change to those readers can take a
   `settingsViewByKey` answer.
2. **The host's editor reaches the app twice.** The settings body takes it
   as `SettingsHostBindings.editor`
   (`packages/texra/src/controllers/settingsView/settingsHostBindings.ts`),
   the setup tools as the `EditorIntegration` reference
   (`packages/texra/src/hosts/editorIntegration.ts`), served only inside
   the setup plugin's process layer (`packages/texra/src/tools/registry.ts`),
   so the extension passes `vscodeEditorIntegration` to both
   (`packages/extension/src/extension.ts`,
   `packages/extension/src/settingsView/SettingsViewProvider.ts`). A
   plugin's process layer is not in the process runtime's context, so the
   body cannot read the reference today. One owner needs the process layer
   itself to serve it; then the binding, the plugin rows' `editor` input
   (`packages/texra/src/controllers/settingsView/pluginRows.ts`) and the
   tool page's editor check read it from context.
3. **A Models row copies its model option field by field.** The item built
   in `packages/texra/src/controllers/settingsView/modelSelection.ts`
   restates the option's label, route label, availability and cost, and
   renames `context` to `contextWindow` for the Models tab. One change to
   the item's shape and its renderer removes the copy.

### Needs a decision first

4. **latexdiff drops a preamble line that says "Here is".**
   `PREAMBLE_SKIP_MARKERS` (`packages/texra/src/latex/latexdiff.ts`) skips
   lines before `\documentclass` that contain `Here is` or `以下是`: the
   chatter a model wrote ahead of a document the deleted pipeline diffed.
   Today latexdiff runs only on a workspace file and its proposed edit, so
   those markers only drop a user's own comment. `%DIF ADD` is latexdiff's
   header and stays. Removing the two keeps such a line in the diff, a
   behaviour change for the approval preview.
5. **"No TikZ figures found" when every figure failed.**
   `packages/extension/src/commands/latex/figCommands.ts` reads an empty
   list from `compileTikzPictures` as "none found", which is also what a
   file whose figures all failed to compile returns (each failure is
   logged at warn with its log tail). Telling the two apart needs a
   wording decision for the failure notice.
6. **The settings view is the last webview channel on hand-written command
   messages.** Every other channel between TeXRA's own ends is
   `effect/rpc` over `packages/texra/src/shared/rpcOverMessages.ts`. The
   settings view keeps the `SETTINGS_VIEW_COMMANDS` table
   (`packages/texra/src/shared/ipc.ts`), about twenty inbound wrapper
   structs (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`),
   a parse-and-cast dispatcher (`handleMessage` in
   `packages/texra/src/controllers/settingsView/settingsViewBody.ts`), a
   ready handshake in each host
   (`packages/extension/src/settingsView/SettingsViewProvider.ts`,
   `packages/desktop/src/renderer/settingsDialog.ts`) and pages pushed as
   patches. Proposed: one RPC group served per panel, as the session
   bridge serves its ports, with the host state as one stream and one
   procedure per command. It rewrites the settings frontend's dispatcher
   and its senders, so it belongs with the UI work, and it adds to each
   bundle what the session change added.
7. **The service client keeps a path for a service from before the digest
   hello** (`packages/texra/src/controllers/server/client.ts`). Every
   released build answers the digest, so the path serves only development
   builds. The same branch also catches a hello that fails neither by
   timeout nor by a refused socket (a reset, a decode failure), and
   `texra service stop` reaches such a service through it, so deleting it
   is a behaviour change to decide first.

## Checked and left

- **`GuiWindowHost.runs.revealProgress` and `.showRunView`**
  (`packages/texra/src/controllers/session/openGuiWindow.ts`) are no-ops on
  the desktop, whose run view is always on screen; optional members would
  add a branch to every caller for no deleted line.
- **The `host.request` switch in `openGuiWindow`** stays a switch: a
  handler map is the same cases as properties, and lifting its multi-step
  cases is single-caller extraction.
- **`getTeXCount` succeeds with a `Result` of two strings**
  (`packages/texra/src/latex/texcount.ts`): a tagged failure would carry
  the same sentence and move the branch to `catchTag` in the one host
  caller. `TeXCountStat { label }` is the extension's quick-pick item
  shape.
- **`DiagnosticsReadFailed.reason`** is printed, never branched on, but it
  is in the diagnostics tool's model-facing text and its producers are in
  `controllers/server/`.
- **`extractTikzPictures` then `compileTikzPictures`** is called as one
  pair by its one host; the suite tests the extraction alone, so merging
  them trades an export for a test boundary.
- **`LATEX_RECOMMENDED_SETTINGS` spells `build/`** where a build-directory
  constant exists: the catalog is browser code and the constant's module
  imports `node:path`.
- **`describeIndent` keeps `toErrorMessage(result.error)`**
  (`packages/texra/src/latex/arxivProcessor.ts`): it joins the cause chain,
  so `result.error.message` would change the text.
- **`invalidatesModelOptions` on the coding-plan rows**
  (`packages/texra/src/shared/settings/settingSurfaces.ts`): derivable for
  two of three rows, so deriving it adds a branch and deletes no field.
- **`settingsToolCommands` and `settingsPluginCommands`**: single-caller
  factories, but each captures the roots, bindings and presentation for a
  page's handlers; inlining them moves some 250 lines into the body for no
  deleted element.
- **The installed-plugin row in `pluginRows.ts`**: a field-by-field copy
  of the plugin listing on purpose; the listing's native entry, hooks and
  ignored files stay off the wire.
- **`TerminalRunFailed.reason`** (`packages/texra/src/tools/setup/platform.ts`):
  `SendToTerminalTool` branches on it, so it is a kind, not a message.
- **`packages/texra/src/housekeeping/constants.ts`**: two lines, read by
  both housekeeping modules, which would otherwise each spell the channel.
- **`UsageLogService.ts` and `installId.ts`**
  (`packages/texra/src/telemetry/`): the install-id read is a separate
  state concern with its own key schema.
- **Both agent CLIs' `prepareLaunch`** read `ChildRuns.autoApproved` and
  the tool's `env` (`packages/texra/src/tools/agentCli/claudeAgent.ts`,
  `codex.ts`); passing them in saves no element, since Codex keeps its own
  workspace rule for a resumed thread.
- **`CodexThreads` and `ClaudeAgentSessions`** are one implementation
  under two services because each plugin's session layer serves its own.
- **`UPDATABLE_ROWS.get`** (`packages/texra/src/tools/setup/ConfigTools.ts`)
  answers `undefined` only in type; a record keyed by the four literals
  needs a cast to build.
- **`ClaudeBackgroundTaskTracker` as a one-card `StreamedToolCards`**
  (`packages/texra/src/tools/agentCli/claudeAgentBackgroundTasks.ts`):
  replacing the class drops a `tool.update` the transcript reads for an
  in-progress call's summary and output.
