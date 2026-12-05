# Logic in the wrong layer: what the 2026-12-03 audit left open

Date: 2026-12-03
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`7c2a341`. It took the open `HostInteractions.dispose` item of the
2026-12-01 and 2026-12-02 notes, then ran three read-only sweeps: the
terminal host, the two GUI hosts with the web UI and the trace viewer, and
the app package outside `ui/` with `packages/llm`.

The PR that adds this note lands thirteen findings under one rule: a fact
is decided in the layer that owns it, and a module sits beside its readers.

- **Harness.** `HostInteractions.dispose` is gone: `session.attach` never
  copied it onto the attachment, so its three calls reached only a suite's
  raw host. `SessionHost` extends `HostInteractions`; the terminal's host
  declares the `dispose` its chat calls. The tool row model carries an exit
  code only for a failed call, which both cards tested for themselves.
- **App.** `common/secrets/storeCredential.ts` (one caller, a generic store
  port) is part of `providerKeyActions.ts`. The pricing predicates left
  `shared/model/modelPicker.ts` for `model/modelOptions.ts`, the webview
  runtime's construction left `shared/session/webviewSessionLayer.ts` for
  the transport, the tracked-signal registry left `shared/signals.ts` for
  the settings state, and the Overleaf help links left the parser for the
  clone copy. `settingsTargetParts` splits a settings target beside the
  schema that spells it; the account row's label is in the copy.
- **Hosts.** The extension's settings view lost a Markdown preview branch
  no path reached. `texra tasks attach` prints through `printableFinalRows`
  (it printed an empty line for a row the chat skips). Three terminal
  accessors that only forwarded are inlined, and a branch for an empty run
  id the schema refuses is gone.

## Open

1. **Landed 2026-12-04 (`modelChipFacts`). The model chip's facts are derived twice.** The terminal's status bar
   (`packages/cli/src/chat/tui/panes/StatusBar.tsx`) and the web picker
   (`packages/texra/src/ui/progress/components/ModelPicker.ts`) each build
   the label, the effective reasoning level's label and the `Pro` mark from
   the selection and its row. One `modelChipFacts(selected, row)` beside
   `effectiveReasoningLevel` (`packages/texra/src/shared/model/modelPicker.ts`)
   would serve both. Left because the terminal reads its row through an
   asynchronous probe and falls back per field, so the shared shape needs a
   look at both call sites together. Apart from that, the terminal reads
   `run.queuedModel ?? run.model` where the web reads `run.model`: a
   visible difference, and a decision.
2. **A pending request's run is read off its payload in the terminal**
   (`packages/cli/src/chat/tui/appInteractionPolicy.ts`,
   `packages/cli/src/chat/tui/state/subscribeApprovals.ts`) where the
   session view's `PendingRequest.runId` names it. They are the same run
   only if every producer writes the asking run into the payload; that was
   not proved, so the swap waits.
3. **"A change to what routes a model"** is the same predicate over
   `credentialChanged` and `modelAccessChanged` in
   `packages/cli/src/chat/tui/modelConnection.ts` and
   `packages/texra/src/controllers/session/hostSnapshotSource.ts`. The two
   subscribe at different points (`appSignalStream` against
   `subscribeAppSignal`), so only the key test could be shared, about ten
   lines.
   Checked 2026-12-04 and left: the key test is already one function,
   `routedApiKeyProvider`, and the snapshot also follows its complement
   (`2026-12-04-ownership-left-open.md`).
4. **`SettingsApp` knows the desktop's push prefix**
   (`packages/texra/src/ui/settings/SettingsApp.ts`: a `desktop:` test).
   Dropping every command outside its own schema would forget the prefix
   but also the warning an unknown command logs today.
5. **Infrastructure in terminal view files.** `copyToClipboard`
   (`packages/cli/src/chat/tui/commands/slashForms.tsx`) spawns with
   `node:child_process` where the sibling
   `packages/cli/src/chat/tui/input/clipboardImage.ts` uses the Effect
   spawner; `shortenCwd`
   (`packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`)
   reads the home directory on a render path. Each has one caller, so a
   move alone deletes nothing.
6. **`'Set API key'` is written three times**
   (`packages/texra/src/ui/copy/instructionActions.ts`,
   `packages/texra/src/ui/progress/components/SessionBanners.ts`,
   `packages/texra/src/ui/settings/components/profile/ProviderKeyList.ts`).

## Checked and left

- **`controllers/session/taskFiles.ts`** is read only by the terminal's
  `runInputs.ts`; moving it needs `glob` in the CLI's dependencies.
- **The typed projections in `shared/constants/latexToolchain.ts`** read
  only by `latex/latexToolchain.ts`: they narrow a file-private table.
- **`tools/editorHost.ts`** is the plugins' declared port; in `hosts/` it
  would make that directory import `tools/`.
- **The two GUI hosts' request handlers, settings providers and startup**
  hold only host API calls; order, guards and rejections are already in
  `openGuiWindow`.
- **`runNoticeText(run) ?? runStatus(run).word`** in the terminal's
  `App.tsx` reads as a dead fallback under `isUnreadable`, but
  `runNoticeText` is typed to answer `null`, so the fallback is what the
  types ask for.
- **The working-directory menu's `root:` prefix**
  (`packages/texra/src/ui/progress/components/composerChipMenus.ts`) also
  guards against the empty value a non-item selection reports.
- **`packages/llm/src`**: vendor branches sit in the modules that own
  vendor rules; nothing found outside the subscription code, which the
  audit leaves to its owner.
