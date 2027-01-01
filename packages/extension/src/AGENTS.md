# VS Code extension guidelines

Folder-scoped addition to the root [AGENTS.md](../../../AGENTS.md) for the VS Code
extension host and its webviews (`progressView`, `settingsView`).

- `packages/extension/src/frontend/` holds the extension-host adapters behind the
  shared UI flows (dialogs, approvals, editors, LaTeX, comments, auth, status
  bar), and `packages/extension/src/common/` the extension-only helpers. Use them
  instead of duplicating logic in commands or webviews.

## Webviews

Generate HTML through `BundledViewContentProvider` and include every common
module path in `localResourceRoots` (a missing one is a 401). Both frontends are
app code that the desktop mounts too, and both call their host over `effect/rpc`
(`packages/texra/src/shared/rpcOverMessages.ts`):

- **`settingsView`** calls `SettingsRpcs`
  (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`): one stream
  of the whole host state and one procedure per command. `SettingsViewProvider`
  serves them from the shared settings body
  (`packages/texra/src/controllers/settingsView/settingsViewBody.ts`), and a
  command outlives the panel it was asked from. Its frontend
  (`packages/texra/src/ui/settings/`) reads the state in `settingsState.ts` and
  asks through `askHost` (`settingsHost.ts`).
- **`progressView`** (sidebar and editor-tab conversation) is event-driven.
  `ProgressViewProvider` routes through `SessionBridge` / `HostDraftRequests`
  (`SessionRpcs` in
  `packages/texra/src/shared/session/sessionFrames.ts`). Its Lit components
  (`packages/texra/src/ui/progress/`) take the `SessionView` and `Surface` records
  as properties and dispatch typed request events.

Name classes `[Domain]View[Component]`. A genuinely new pattern updates this
section, not a silent third variant. Read `packages/texra/src/ui/README.md` before
adding a control, an icon or a local style override.

## Checking a change

After a change to the manifest, activation or webview assets, run
`npm run compile:fast && npm run test:vscode`, and once more with
`-- --vscode minimum`. It checks in a real VS Code that the extension activates, that
every command is registered and that its tabs open. Nothing checks what the webviews
draw: open them by hand after a change to the shared UI.

## Errors and commands

- Surface errors with `showLoggedErrorMessage`
  (`packages/extension/src/frontend/ui/errorHandlingUtils.ts`); notices go through
  `vscodeUi` (`packages/extension/src/frontend/hosts/VscodeUiHost.ts`).
- Run VS Code commands with `executeVscodeCommand`
  (`packages/extension/src/frontend/system/commandUtils.ts`) and shell commands
  with `executeCommand` (`packages/harness/src/utils/system/execUtils.ts`).
