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
  whether a per-chat policy is a harness request. On a failed run-policy
  write the chat already holds its new launch preference. The transition
  needs a retry contract that preserves a later, independently granted
  run permission. Restoring the old preference would also affect future
  launches. Keep these two scopes explicit in that decision.
- Section 1 of the 2026-11-28 note is unchanged: the two headless readings
  of a live child, the pill's spend, the terminal title, the compile
  fixer's launch config, the approval card's `openProposed`.

## 2. Free

- **Installed plugin actions.** The GUI and terminal use
  `pluginRowSwitchable` for the row they are showing. When asked to trust
  or enable a plugin the harness reads its current files again, since
  they may have changed after the listing. An unreadable plugin or one
  with unsupported code cannot be reviewed. Whether the GUI should
  additionally allow turning off an already-enabled broken plugin is a
  product choice. The CLI's explicit disable command can do that today.
- **The model picker now computes its effective reasoning level once.**
  The chip and radio group consume that result. The GUI uses the route's
  nearest supported effort and renders separately styled segments. The
  terminal status bar has asynchronous route data and a compact layout.
  Those renderers keep their own presentation. The effort form strips the
  effort and preserves `+pro` when requesting route defaults. The two
  existing helpers respectively strip the mode and require a new effort.
- **Implemented.** The terminal, GUI and headless CLI read the signed-in
  message from `SUBSCRIPTION_AUTH_COPY` using the provider and account.
  Each host retains its own cancellation and output contract.
- **Reviewed.** Settings navigation reads the editor integration snapshot
  that supplies the recommended settings on the page itself. Desktop
  provides no such integration. A host-name check would also show the
  page before its data arrives or after the integration fails.
- **Reviewed.** The GUI setup launcher owns the initial user instruction.
  Selecting the setup agent in the terminal waits for the user's first
  message. Moving the GUI instruction into the agent would add an export
  with a single caller.
- **Reviewed.** The device-code prompt's details and verification URL
  already have shared owners. GUI dialogs and terminal progress output
  retain their separate interaction and cancellation behavior. The
  settings install, apply and reset notices each belong to one command.

## Checked and left alone

- **The headless tool-edit prompt heads with `toolEditDiffLabel`**, not
  `REQUEST_ASK.edit`: it prints the diff under that title, so the diff's
  label is the right heading there.
- **`cliState.ts` sorts detached children** by creation time: they are
  roots only in this terminal and are not in `view.order`.
- **Each host passes `defaultNodeStorageRoot()`**: a shared default, with
  the CLI's override; no rule differs.
