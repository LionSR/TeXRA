# The app: what the 2026-12-05 sweep left open

Date: 2026-12-05
Status: proposed

## Lean and LaTeX

The area (`packages/texra/src/tools/lean/`, `packages/texra/src/latex/`,
`packages/texra/src/utils/`, `packages/texra/src/platform/` and the toolchain
catalog `packages/texra/src/shared/constants/latexToolchain.ts`) is
near-exhausted, as the 2026-12-03 ad-hoc scan found: the Lean server is
already a scoped service over `effect/process` and the harness's JSON-RPC
connection, the pool is a `LayerMap`, the arXiv download retries on a
`Schedule` and extracts with effect's `Tar` decoder. This pass found no
large theme; what survived verification is small.

Landed, one commit each:

- Ghostscript's Windows names (item 2 of
  `2026-11-28-app-left-open.md`, first half): `toolCandidates`
  (`packages/texra/src/utils/system/binaryResolver.ts`) reads the catalog
  entries' `alternates` instead of spelling `gswin64c`/`gswin32c` again;
  the Windows candidate list is the same list in the same order.
- `runLakeCommand(workspaceRoot, args)` runs `lake` in its lane itself;
  the single-caller `executeLake` and the `LakeCommandOptions` bag are gone.
- The Lean port's `executeProjectCommand` declares
  `LeanProjectCommandError | LeanStartError` (both now in `leanTypes.ts`)
  instead of a plain `Error`, the four Lean tools declare `ToolError`, and
  the single-caller `executeLeanDiagnosticsTool` wrapper is gone.
- `criticizeCalls` (an `includes` guard over the scanner's own `indexOf`)
  is inlined into `parseCriticismAnnotations`.
- `IndentLatexResult`'s error case carries `PlatformError | ToolMissing`,
  not `unknown`.
- latexdiff's math-fragment fixes are returned without a copying spread.
- `toLeanDiagnostic` keeps the decoded LSP range instead of copying it
  field by field, and the single-caller `lspSeverityToVsCode` is gone.

Open, in the order worth taking:

1. **The Perl-script sets are a property of five catalog entries.**
   `WINDOWS_EXTENSIONLESS_PERL_TOOLS` and `TEXMF_SCRIPTS`
   (`packages/texra/src/utils/system/binaryResolver.ts:19`, `:31`) name
   `latexdiff`, `latexdiff-vc`, `latexindent`, `latexmk` and, for the
   second only, `texcount`. As a catalog field they would be stated once,
   but nobody recorded why `texcount` is not launched through Perl when an
   extensionless copy is found on Windows; that wants a Windows machine with
   TeX Live before the two sets become one field.
2. **`lean_project restart_server` and the lake commands report a failed
   start without the setup advice.** `withServer`
   (`packages/texra/src/tools/lean/direct/leanServerPool.ts:220`) turns a
   `LeanStartError` into `LeanUnavailable` with "Install elan so that `lake`
   is on PATH"; the leases in the `restart_server` branch (`:278`) and in
   `runLake` (`:230`) let the bare start error through, so the same missing
   toolchain reads differently by command. Routing them through the same
   mapping changes a tool result's text, so it is its own decision.
   Landed 2026-12-12: the pool's `lease`, which every start goes through,
   adds the advice, so every Lean command reports a failed start alike.
3. **latexdiff drops a preamble line that says "Here is"** (item 3 of the
   2026-11-28 note, unchanged): `PREAMBLE_SKIP_MARKERS`
   (`packages/texra/src/latex/latexdiff.ts:287`).
4. **"No TikZ figures found" when every figure failed** (item 4 of the
   2026-11-28 note, unchanged):
   `packages/extension/src/commands/latex/figCommands.ts:64`.
5. **`renderPrompt` on the `./plugins` entry** (item 1 of the 2026-11-28
   note): the 0.x SDK's public surface, left.

Checked and left:

- **Folding `braceBalancedMacro.ts` into `criticismParser.ts`**, its one
  reader: `2026-11-14-unified-latex-for-latex-extraction.md` proposes a
  spike that may replace the scanner wholesale, so the module waits for it.
- **`heldRoots` reads `servers.rcMap.state`**
  (`packages/texra/src/tools/lean/direct/leanServerPool.ts:101`): effect
  documents `RcMap.state` and its `State` type as stable and meant for
  inspection, and `RcMap.keys` cannot
  tell a starting server from a started one.
- **`LeanLanguageServices.inspect` answers a `Result`** where the other
  calls fail with tags: the tool renders both an empty answer and a failure
  as one error result, so the error channel would add a `catch` and remove
  nothing.
- **`describeIndent` keeps `toErrorMessage(result.error)`** rather than
  `result.error.message`: the former joins the cause chain, so the text
  would change.
- **`TeXCountStat { label }`** is the extension's quick-pick item shape.
- **The Lean programs' modules** (`packages/texra/src/tools/lean/programs/`)
  are recorded in a step and their text is model-visible.
- **`overleafClone.ts` and `overleafProject.ts`** handle a git token:
  outside this sweep.
- **The lake lane as a server semaphore** and **`TEX_TOOLS` from the
  catalog** are refused (`LEAN-lake-lane-server-semaphore` in
  `.agents/docs/refuted-candidates.json`, and the 2026-12-04
  near-exhausted note).

## Controllers and shared state

Scope: `packages/texra/src/controllers/` outside `session/` and
`server/` (settings view, approval, model access, onboarding, export,
progress view, main view), `packages/texra/src/shared/` (settings view,
settings, model, commands, utils, launcher), and the app's `telemetry/`,
`housekeeping/`, `model/`, `common/`, `hosts/` and `types/`, on `main` at
`6cba3eb`. A consumer count over every export in scope found no export
without a reader; what is left is single-caller structure and a few facts
spelled twice.

### Landed

- The Memory page's handler is a case of the settings body's table and its
  message a local of `settingsViewMessages.ts`; `settingsMemoryCommands.ts`
  and `memoryViewMessages.ts` are gone.
- The Models page builds its rows in `buildModelSelectionPage` itself
  (`buildSelectionItems`, `PlacedItem` and the `MODEL_SOURCE_ORDER` alias of
  `API_KEY_PROVIDER_IDS` are gone).
- `buildToolDashboardItems` keeps the carded plugins and builds the fields
  both item kinds show in one pass (`visibleToolPlugins` is gone).
- `DEFAULT_LATEX_SETTINGS_STATUS.installed` maps `LATEX_DEPENDENCIES`
  instead of listing its five keys again.
- `SettingsPresentation` lost `post`, which no page module read.
- The chat export's input types live in `chatExport/formatSpec.ts`;
  `controllers/export/schemas.ts`, which held no schema, is gone.

### Open

1. **Landed 2026-12-06: the two functions are the LaTeX page's, in
   `settingsToolCommands.ts`; the file is gone, the detection failure logs
   on `SETTINGS_LOG_CHANNEL`, and the suite is
   `packages/texra/test/controllers/SettingsToolCommands.vitest.ts`.**
   **`LatexToolingController.ts` is a module of two single-reader
   functions.** `isAllowedLatexInstallCommand` (line 41) and
   `detectLatexSettingsStatus` (line 49) are read only by
   `packages/texra/src/controllers/settingsView/settingsToolCommands.ts`,
   the LaTeX page's module, and the suite
   `packages/texra/test/controllers/LatexToolingController.vitest.ts`.
   Folding them into the page module deletes a file and two exports, but
   `packages/texra/src/shared/constants/latexToolchain.ts:198` cites the
   module's path, and that file belonged to another worker of this sweep.
   The fold, the comment and the suite's import go together; its log
   channel (`'LatexToolingController'`, line 26) should then become the
   page's `SETTINGS_LOG_CHANNEL`, a change to where the detection failure is
   logged.
2. **Landed 2026-12-06: the request, the result, the output cap and
   `TerminalRunFailed` are declared beside `SetupPlatformShape.terminal`
   in `packages/texra/src/tools/setup/platform.ts`; `uiHosts.ts` keeps the
   dialogs.**
   **The terminal-run port's types sit in `hosts/uiHosts.ts`**
   (`TerminalRunRequest` line 124, `TERMINAL_OUTPUT_MAX_CHARS` line 132,
   `TerminalRunFailed` line 169), beside the dialogs and the browser opener,
   while their one port is `SetupPlatformShape.terminal`
   (`packages/texra/src/tools/setup/platform.ts:52`) and their readers are
   the setup tools and the extension's runner. Moving them to the port is a
   change in `tools/`, which another worker held.
3. **The host's editor reaches the app twice.** The settings body takes it
   as `SettingsHostBindings.editor`
   (`packages/texra/src/controllers/settingsView/settingsHostBindings.ts:63`),
   the setup tools as the `EditorIntegration` reference
   (`packages/texra/src/hosts/editorIntegration.ts:30`), served only inside
   the setup plugin's process layer (`packages/texra/src/tools/registry.ts:228`),
   so the extension passes `vscodeEditorIntegration` to both
   (`packages/extension/src/extension.ts:158`,
   `packages/extension/src/settingsView/SettingsViewProvider.ts:113`). A
   plugin's process layer is not in the process runtime's context, so the
   body cannot read the reference today; one owner needs the process layer
   itself to serve it, and then the binding, `buildPluginRows`'s `editor`
   input and the tool page's `requireEditor` read it from context.
4. **`TEXRA_SETTINGS.settingsViewRow` repeats `settingsViewByKey`'s check
   and throws a plain `Error`**
   (`packages/texra/src/shared/settings/texraSettings.ts:335`). Its readers
   are render code under `packages/texra/src/ui/settings/`, where a missing
   row is a defect; it stays until a change to those readers can take a
   `settingsViewByKey` answer.
5. Items 3 and 4 of `2026-12-04-ownership-left-open.md` "## App, llm and
   host decisions" and item 7 of `2026-12-04-responsibility-audit-left-open.md`
   (the enable-a-model catalog built twice) are unchanged: one list changes
   what `texra models enabled` prints.

### Checked and left

- **`invalidatesModelOptions` on the coding-plan rows**
  (`packages/texra/src/shared/settings/settingSurfaces.ts:216`, `:245`):
  derivable from `CODING_PLAN_SUBSCRIPTIONS`, but the Codex context-window
  row (line 182) keeps the column, so deriving two of three adds a branch to
  the body's `settingWritten` and deletes no field.
- **`settingsToolCommands` and `settingsPluginCommands`**: single-caller
  factories, but each captures the roots, bindings and presentation for a
  page's handlers, pages and followers; inlining them moves some 250 lines
  into the body for no deleted element.
- **The installed-plugin row in `pluginRows.ts`**: a field-by-field copy of
  `PluginListing`, which is a projection: the listing's native entry, hooks
  and ignored files stay off the wire the view and `/plugins` read.
- **`TerminalRunFailed.reason`**: `SendToTerminalTool` branches on it, so it
  is a kind, not a message.
- **`housekeeping/constants.ts`**: two lines, read by both housekeeping
  modules, which would otherwise each spell the channel.
- **The export's `FormatSpec` table**: two formats read it, with a header,
  a footer and a renderer table each.
- **`UsageLogService.ts` and `installId.ts`**: the install-ID read is a
  separate state concern with its own key schema; folding it into the
  sender deletes a file and no element.
- **`openDirectory` beside `revealPath`** (item 5 of the 2026-12-04
  responsibility note): the window host's verb is in `controllers/session/`,
  which another worker held.

## Agent plugins

Read: `packages/texra/src/tools/agentCli/`, `tools/setup/`, `tools/comment/`,
`tools/userQuestion/`, `tools/theory/` and `packages/texra/src/agent/`, with
every export's consumers grepped.

### Landed

- The SDK probe's `classifyImportError` option is gone: the "Unsupported
  platform" message it rewrote comes from the Codex SDK's `findCodexPath`,
  which runs at client construction, never at the import the probe makes.
- A vendor CLI names its global npm package (`globalPackage`) and
  `resolveBinary` builds both npm-prefix roots from it, instead of each
  vendor writing a `globalPrefixRoots` function.
- `codexShared.ts` (seven exports, one consumer) is folded into `codex.ts`.
- A Codex item's card is built in the stream handler; the single-caller
  `publishCodexItemProgress` is gone and the file-change builder takes the
  status to show instead of being overwritten.
- `claudeAgentShared.ts` (one source consumer) is folded into
  `claudeAgent.ts`; the suites read `CLAUDE_AGENT_DEFAULT_MODEL` and
  `claudeResultUsage` from there.
- `claudeCodeRun` and `readClaudeCodeRun` are one function.
- `codexRun` declares `ToolError` only; nothing it runs raises
  `StateReadFailed`.
- The Codex effort probe's per-key lanes sit in its `Context.Reference`
  beside the answers, not in a module-level `Map`.
- A failed Claude Code turn's message is one variable; the unreachable
  "reported a failed turn without throwing" fallback is gone.
- `agentWorkspaceOptions.ts` is folded into `agentCliShared.ts`.

### Open

1. **Landed 2026-12-06: `openCodexClient` (`codexImport.ts`) maps the SDK
   import, the binary lookup and the client's construction to a
   `ToolError`, and `prepareLaunch` drops its `instanceof` catch; the
   regression test is in
   `packages/texra/test/tools/AgentCliSessionStores.vitest.ts`, over the
   `CliBinaries` service rather than a module mock.**
   **Codex makes a vendor lookup failure a defect; Claude Code makes it the
   call's error.** `packages/texra/src/tools/agentCli/codex.ts:589` dies on
   every failure of `createCodexThread` that is not a `ToolError`, so a
   `VendorPackageLookupFailed` from `importCodexClass` or
   `findCodexBinaryPath` crashes the call, while `claudeAgent.ts` maps the
   same failures to a `ToolError` (`asToolError` on the SDK import, a
   "Could not locate the Claude Code binary" message on the lookup).
   Proposed: `Effect.mapError(asToolError)` on `openCodexClient` and drop
   the `instanceof` catch. Left: it changes the result the model reads and
   needs its one regression test, which wants a module mock of the vendor
   lookup.
2. **Landed 2026-12-06: both are `Cache.makeWith` services (`CliBinaries`,
   `CodexRouteEfforts`) served by their plugins' `processLayer`;
   `definePlugin` now takes the process and session layers' services as
   two parameters. The availability probe reads `CliBinaries` with
   `Effect.serviceOption`; the one global permit became one per key, as no
   two keys share a side effect that needed it.**
   **Two hand-written caches over what `Effect.Cache` does.**
   `FoundCliBinaries` (`vendorPackages.ts:290`: a `Map` plus a global
   `Semaphore`, a miss not kept) and `CodexRouteEfforts`
   (`codexConfig.ts:127`: a `Map` plus per-key lanes, a timeout not kept)
   are `Cache.makeWith` with a `timeToLive` of zero for a miss or a
   failure, and its own per-key deduplication. Left: a `Cache` is built in
   an Effect, so it needs the plugin's `processLayer`, which the
   availability probe (run outside any step) reads only through
   `Effect.serviceOption`; and the binary cache's one global permit would
   become per key, so the two CLIs' `npm prefix -g` lookups could overlap.
3. **Checked 2026-12-06 and left: the dropped update is read (the
   transcript takes an in-progress `tool.end`'s summary and output, which a
   `tool.start` does not carry); the cause and its fix are recorded in
   [`2026-12-06-natives-left-open.md`](2026-12-06-natives-left-open.md).**
   **`ClaudeBackgroundTaskTracker` is a one-card `StreamedToolCards`.**
   `claudeAgentBackgroundTasks.ts:51` opens its card and then updates it
   with the same log, which `StreamedToolCards.openOrUpdate` would not do.
   Left: replacing the class drops that `tool.update` event, a change in the
   rows a turn writes.

### Checked and left

- Both `prepareLaunch` functions read `ChildRuns.autoApproved` and the
  tool's `env` (`claudeAgent.ts:573`, `codex.ts:575`); passing them to
  `prepare` moves two reads into `agentCliTool` and saves no element, since
  Codex keeps its own workspace rule for a resumed thread.
- The `hostCapability` tools' own absence checks
  (`InvokeCommandTool.ts:62`, `SendToTerminalTool.ts:54`,
  `InstallVscodeExtensionTool.ts:37`) stay: the capability gate is the
  step's offer, the service's optional member is still typed absent, so
  removing the check is not type-provable.
- `UPDATABLE_ROWS.get` (`ConfigTools.ts:132`) answers `undefined` only in
  type; a record keyed by the four literals needs a cast to build.
- `CodexThreads` and `ClaudeAgentSessions` are one implementation under two
  services because each plugin's `sessionLayer` serves its own.
- `ProbeEnvironmentTool.ts`, `UnsetApiKeyTool.ts`, `claudeAgentConfig.ts`
  and the Claude Code plugin's key check are credential code, not read for
  changes.
- `setup/`, `comment/`, `userQuestion/`, `theory/` and `agent/` hold no
  dead export, single-caller helper or compatibility reader.
