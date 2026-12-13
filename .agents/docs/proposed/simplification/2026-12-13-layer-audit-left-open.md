# Logic in the wrong layer: what the 2026-12-13 audit left open

Date: 2026-12-13
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`2c47ab7`. It took item 3 of the
[2026-12-12 note](2026-12-12-layer-audit-left-open.md) and item 5 of the
[2026-12-04 responsibility note](2026-12-04-responsibility-audit-left-open.md),
then swept four lenses: the import direction inside the harness, the app
and the terminal; a rule each host implements for itself; domain logic in
rendering code; and infrastructure or provider knowledge the app writes
beside a lower layer's owner. Each candidate was checked against
`.agents/docs/refuted-candidates.json` and the earlier notes.

The PR that adds this note lands nine findings, one commit each. Their
theme: a status surface, a sibling tool or another host already answers
the question through a lower layer's owner, and one site answered it
again, differently.

- **A LaTeX tool runs where its probe finds it.** `probeCommand`
  (`packages/texra/src/utils/system/toolChecks.ts`) falls back to
  `findCommand` (`packages/texra/src/utils/system/binaryResolver.ts`: a
  TeX Live `.pl` script, a `kpsewhich` hit, a Windows build under another
  name) and reports the tool installed; `runTool` spawned the bare name
  alone. A tool only the fallback finds showed as installed on the doctor,
  the setup assistant, the settings tab and the banner, and failed every
  run with "did not finish", which is not the `ToolMissing` the pdflatex
  fallback in `packages/texra/src/latex/texTools.ts` waits for. `runTool`
  launches what `findCommand` answers when the name does not start, and a
  tool found nowhere is missing with no second probe.
- **The extension checks its resources root.** The desktop and the
  terminal call `checkResourcesPath`
  (`packages/texra/src/controllers/texraProcessLayer.ts`) before building
  the process layer; `packages/extension/src/extension.ts` passed its path
  unchecked, so a bundle without `resources/` failed at the first skill or
  plugin read instead of at activation, by its path.
- **The desktop terminal's home directory is `homeDirectory`'s**
  (`packages/desktop/src/main/desktopProjectBindings.ts`). It read
  `os.homedir()` itself and took an empty string as a home. The 2026-12-08
  note listed this site as taken by #15425, which did not touch it.
- **The settings view opens a folder as the window does.** The settings
  bindings' `revealPath` is `openDirectory`
  (`packages/texra/src/controllers/settingsView/settingsHostBindings.ts`),
  and the desktop binds it to the open the run folder and the log folder
  take. Before, "Open your memory folder" selected the folder inside its
  parent.
- **`/models` names a model's provider as the Models tab does.**
  `enableableModelRows`
  (`packages/texra/src/controllers/settingsView/modelSelection.ts`) carries
  `providerLabel`; the form printed the source id (`kimiCode`, `openai`).
- **The diagnostics tool names a file as the file tools do**
  (`packages/texra/src/tools/DiagnosticsTool.ts`): `resolveToolPath`'s
  `display`, not the absolute path.
- **The blueprint program takes the LaTeX files a directory expands to.**
  `checked` (`packages/texra/src/tools/lean/programs/checked.js`) matched
  `.tex` case-sensitively; each task now states what it takes, the
  blueprint the extensions `isLatexFile` takes, as `annotate` does.
- **TeXRA names itself from one constant.** `TEXRA_CLIENT`
  (`packages/texra/src/shared/constants/texraClient.ts`) moves below the
  tools. Loogle was told `TeXRA-VSCode-Extension` on every host, and the
  Claude Agent SDK's client app was a second literal of the id.
- **A subscription's switch row is named once.**
  `PREFER_SUBSCRIPTION_SETTINGS`
  (`packages/harness/src/shared/state/stateSettings.ts`) is read by
  `SubscriptionPreference` and by the settings section, whose descriptor
  drops `preference`.

## Open

1. **The spend a run shows is the run's tree in the windows and the whole
   task in the terminal.** `renderUsagePanel`
   (`packages/texra/src/ui/progress/components/BaseRunContent.ts`) shows the
   selected run's `treeUsage` and its own calls; `taskCostStatus`
   (`packages/cli/src/chat/tui/sessionStatus.ts`) shows the root's
   "whichever run they describe". With a child selected the two figures
   and the "own model calls" share differ. Decision first: run spend or
   task spend. Then one reading beside `agentsSpent`
   (`packages/texra/src/ui/copy/tokenUsage.ts`) for both.
2. **A usage window's model is written into its name and parsed back in
   two layers.** llm prefixes `<model>:` (`addRemainingWindows`,
   `packages/llm/src/providers/planUsage.ts`) and reads the span off the
   part after the last colon; `subscriptionUsageWindowLabel`
   (`packages/texra/src/ui/copy/subscriptionUsage.ts`) splits on the same
   colon for its prefix. They agree. `PlanUsageWindow` carrying
   `model?: string` and a bare `name` would end both parses; the name is
   also the dedupe key in llm, what the resources tool shows the model and
   a field of the app's stored usage shape, so it is one change across
   three packages.
3. **The setup model's subscription fallback covers ChatGPT alone.**
   `readSetupModels` (`packages/texra/src/model/setupCredentialAccess.ts`)
   names `'chatgpt'`, `'chatgpt-subscription'` and `'openai'`; a Grok
   account that does not serve the xAI probe model gets no fallback.
   `SUBSCRIPTION_ROUTES` and `PLAN_ROUTES` hold the provider of each
   sign-in. Left because the file is sign-in code changed two days before
   this run.
4. **OpenAI's temperature rule sits in llm's generic prelude.**
   `sampled` (`packages/llm/src/api/configuration.ts`) is the one provider
   branch there; every other provider's temperature rule is a row of
   `RESPONSES_ROUTES`. Moving it changes what a request carries on each
   OpenAI route, so it wants a live check; take it with item 13 of the
   2026-12-12 responsibility note (MiniMax).
5. **The probe and the run search in different orders.** `findCommand`
   reads the app's directories first, the child's `PATH` has them last
   (`extendEnvPath`), so with two installs the doctor can name a binary
   other than the one that runs. One order needs a decision on which wins.
6. **The comment tool and the Lean tools name a file their own way.**
   `inline_comment` prints the absolute path on `add` because its `list`
   prints the host's; the Lean tools echo the path as the model wrote it.
   `display` on all of them means the comment provider answering relative
   paths.
7. **"Redact with this machine's home" is written twice**
   (`packages/cli/src/runtime/doctor.ts`,
   `packages/desktop/src/main/desktopAppLog.ts`), with the same result.
   Two callers; left.
8. Items 1, 2, 4 and 5 of the 2026-12-12 note, items 2 to 4 of the
   2026-12-11 note and items 1, 3 and 4 of the 2026-12-10 note stand.

## Checked and left

- **The harness's import direction**: `scripts/check-import-boundaries.mjs`
  holds, and no `shared/` module reads `agent/`. `processExit`
  (`packages/harness/src/shared/schemas/runRecords.ts`) has one caller, in
  `tools/bash.ts`; it stays beside the schema until item 2 of the
  2026-12-12 note decides where an exit is read. `blobAddress`
  (`packages/harness/src/utils/core/idHash.ts`) is store vocabulary in
  `utils/` with four readers; moving it changes imports only.
- **The app's import direction**: `shared/` reads `model/` and
  `telemetry/` for one constant and one type; every `@ui/` import outside
  `ui/` is copy. In the terminal, `runtime/headless/taskAttach.ts` reading
  `chat/tui/panes/` is the held item of the 2026-11-25 note.
- **One writer for a model selection string**
  (`packages/cli/src/chat/tui/forms/EffortListForm.tsx`,
  `modelChoiceWithEffort` in
  `packages/texra/src/shared/model/modelPicker.ts`): llm-zoo's
  `formatModelRef` takes a `ModelRef`, and the picker's rows carry a plain
  string, so each site would need a cast or a second lookup. Tried and
  reverted in this PR.
- **The host request handlers and the settings bindings of the two
  windows**: no handler body repeats; order, guards and wording are in
  `openGuiWindow` and `makeSettingsViewBody`.
- **Storage files read by path in the app**: none. The session database,
  `trace.json` and the memory folder are opened through the harness.
