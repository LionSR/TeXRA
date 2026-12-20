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
2. **A Models row copies its model option field by field.** The item built
   in `packages/texra/src/controllers/settingsView/modelSelection.ts`
   restates the option's label, route label, availability and cost, and
   renames `context` to `contextWindow` for the Models tab. One change to
   the item's shape and its renderer removes the copy.

### Needs the UI work

3. **The settings view is the last webview channel on hand-written command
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
