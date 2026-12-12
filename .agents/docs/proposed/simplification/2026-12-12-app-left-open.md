# The app: what the 2026-12-12 sweep left open

Date: 2026-12-12
Status: proposed
Origin: the Saturday sweep of `packages/texra/src` outside `ui/`, on `main` at
`593d44f`. Two read-only scans, one over `latex/` and `tools/`, one over the
controllers, agent, model, telemetry, common and shared code, each checked
against `.agents/docs/refuted-candidates.json` and the notes from 2026-12-01
on. A failed LaTeX tool run landed as one `ToolRunFailed` in the PR that adds
this note; the Lean tools' failures and the Claude Code integration's name
landed beside it (#15475).

## Open

1. **The settings view is the last webview channel on hand-written command
   messages.** Every other channel between TeXRA's own ends is `effect/rpc`
   over `packages/texra/src/shared/rpcOverMessages.ts` (the session ports,
   the service's window calls, the desktop prompts). The settings view keeps
   the `SETTINGS_VIEW_COMMANDS` table (`packages/texra/src/shared/ipc.ts`),
   about twenty inbound wrapper structs
   (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`), a
   parse-and-cast dispatcher (`handleMessage` in
   `packages/texra/src/controllers/settingsView/settingsViewBody.ts`), a ready
   handshake in each host
   (`packages/extension/src/settingsView/SettingsViewProvider.ts`,
   `packages/desktop/src/renderer/settingsDialog.ts`) and pages pushed as
   patches. Proposed: one `SettingsRpcs` group served per panel, as
   `SessionBridge` serves its ports, with the host state as one stream and
   one procedure per command. It rewrites `ui/settings`'s dispatcher and its
   twelve senders, so it belongs with the UI work, and it adds to each bundle
   what the session move added.
2. **The service client keeps a path for a service from before the digest
   hello** (`packages/texra/src/controllers/server/client.ts`, eight sites in
   the file). Every released build answers the digest, so the path serves
   only development builds. The same branch also catches a hello that fails
   neither by timeout nor by a refused socket (a reset, a decode failure),
   and `texra service stop` reaches such a service through it, so deleting
   it is a behavior change to decide first.
