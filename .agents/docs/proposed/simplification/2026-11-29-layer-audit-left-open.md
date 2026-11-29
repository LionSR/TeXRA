# Logic in the wrong layer: what the 2026-11-29 audit left open

Date: 2026-11-29
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`1477ad3`. It started from the open items of
`2026-11-28-layer-audit-left-open.md`, then ran two read-only sweeps: one of
the three hosts for a rule each decides, one of the app's views and the
harness for a rule decided at render time. No PR was open.

The PR that adds this note lands eight findings under one rule: a view or a
host reads what the layer below already decided.

- **Harness.** `SkillDisplayItem.locked` says a skill's source is switched
  off. The settings page tested the source list itself; the terminal's list
  had no lock, so toggling such a skill wrote a name that changed nothing.
  (A switched-off plugin's skills are not listed at all.)
- **App controller.** `HostSnapshot.setup` carries the welcome page's rows,
  `ready` and `chatGptSignIn` from the read that answers the funnel's
  credential; the page filtered, derived and tested a plan route.
  `openGuiWindow` derives `setupNotices` from the host's `gettingStarted`.
- **One function in the app.** `agentsSpent` and `isPlanRoute`
  (`packages/texra/src/ui/copy/tokenUsage.ts`,
  `packages/texra/src/ui/copy/modelAccess.ts`) and `modelRefOf`
  (`packages/texra/src/shared/model/modelPicker.ts`).
- **Hosts.** The terminal's `/resume all` reads `view.order`, the model list
  and `/effort` trust that a row's `efforts` means a choice, and the
  extension's pill reads `isEmptyUsage`.

What follows is left open, in the order worth taking.

## 1. A decision first

- **The two tool-card renderers each decide which section repeats the
  header.** `renderToolSections`
  (`packages/texra/src/ui/progress/formatters/logFormatters/toolFormatters/toolSections.ts`)
  drops a `file` section whose path is the row's line and an `identifier`
  the line quotes; `isHeaderRedundantSection`
  (`packages/cli/src/chat/tui/panes/toolRenderers.tsx`) drops any `file`
  section with no line range, every unlabeled `yaml` dump and most `shell`
  ones. One row shows different sections per surface. The owner is the row
  model (`packages/harness/src/shared/transcript/toolRowModel.ts`), which
  already withholds an output its sections carry. Decision: which rule a
  row keeps, since the two surfaces head a row with different text.
- **The card opens an edit by `toolDisplayKind === 'edit'`** in the same
  web formatter, where the turn layout keeps it in view by
  `isEditLikeToolName`: a delegated agent's `multiedit` stays in view and
  opens collapsed. An `isEdit` fact on `ToolRowModel` serves both.
- **Showing a file is decided in two hosts.** `prepareFileForDisplay`
  (`packages/extension/src/frontend/latex/openBuild.ts`) and
  `buildDisplayProgram` (`packages/desktop/src/main/desktopPreviewHost.ts`)
  both check the file exists, word "File not found", open anything that is
  not TeX and build the rest. They differ on a missing file (a notice
  against a failure) and on where a workspace file builds. One function
  beside `compileForDisplay` with the host's open, build and show as ports;
  the decision is whether a missing file fails.
- **The terminal turns a chat approval policy into run grants**
  (`setApprovalPolicy`, `packages/cli/src/chat/tui/runChatTui.tsx`): `yolo`
  grants a bypass on the root, leaving it revokes one, anything else sets a
  limit. The GUI hosts change the project's policy instead. Decision:
  whether a per-chat policy is a harness request.
- Section 1 of the 2026-11-28 note is unchanged: the two headless readings
  of a live child, the pill's spend, the terminal title, the compile
  fixer's launch config, the approval card's `openProposed`.

## 2. Free

- **Whether a plugin's switch can be flipped** is restated in
  `pluginRowSwitchable` (`packages/texra/src/ui/copy/plugins.ts`) from the
  harness's rule (`packages/harness/src/common/plugins/pluginTrust.ts`
  refuses a plugin with code components). The installed plugin's info
  should say it can be enabled; it is a public-surface change.
- **The model chip is composed twice**: `ModelPicker.ts` and
  `packages/cli/src/chat/tui/panes/StatusBar.tsx` both join the label, the
  level and "Pro", which `modelSelectionLabel` words for two other callers.
  `packages/cli/src/chat/tui/forms/EffortListForm.tsx` rebuilds
  `ref+mode` by hand.
- **The terminal's `/login` composes the signed-in sentence** that
  `announceSignIn`
  (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
  composes for the GUI hosts; `announceSignIn` also drops a cancelled
  sign-in, which the terminal reports.
- **The settings nav guesses "this host has an editor"** from the LaTeX
  page's payload (`packages/texra/src/ui/settings/SettingsApp.ts`).
- **The setup run's first instruction** is in
  `packages/texra/src/controllers/onboarding/setupLaunch.ts`, away from the
  setup agent's text in `packages/texra/src/agent/entryAgent.ts`.
- The device-code dialog and the settings controller's inline notices,
  from the 2026-11-28 note.

## Checked and left alone

- **The headless tool-edit prompt heads with `toolEditDiffLabel`**, not
  `REQUEST_ASK.edit`: it prints the diff under that title, so the diff's
  label is the right heading there.
- **`cliState.ts` sorts detached children** by creation time: they are
  roots only in this terminal and are not in `view.order`.
- **Each host passes `defaultNodeStorageRoot()`**: a shared default, with
  the CLI's override; no rule differs.
