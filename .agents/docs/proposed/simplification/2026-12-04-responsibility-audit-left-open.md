# Responsibility audit: what the 2026-12-04 run left open

Date: 2026-12-04
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `33b4198`. It started from the open items of
`2026-12-03-responsibility-audit-left-open.md` and two read-only
comparisons: the harness against itself, and the app against its three
hosts and llm. Both ran a clone scan (six-line windows, identifiers
normalized) and found no copied block: what is left is one rule written
differently at several sites, and most of those need a decision.

The PR that adds this note lands five findings, one commit each:

- `isPathName` (`packages/harness/src/utils/system/platformPaths.ts`) is
  the one test for "this variable is PATH", read by `withExtendedPath`,
  the MCP server's environment and the Windows command resolver. The
  server tested the platform's casing while `withExtendedPath` collapses
  any casing, so on POSIX a project `.env` `Path=…` passed the server's
  filter and then replaced the PATH its command is pinned on.
- The session label's prompt
  (`packages/harness/src/agent/runtime/sessionDescription.ts`) escapes the
  label and the instruction, as every other model-facing envelope does.
- `scriptTitle` (`packages/harness/src/shared/tools/toolInputPreview.ts`)
  is the one reading of a script call's title. Four sites read it; two
  kept an empty title, so a background receipt read "The script '' runs…".
- `describeRunNotice` (`packages/harness/src/tools/executionFormatters.ts`)
  reads `isUnreadable` in place of its two notice kinds.
- The terminal's `/login` toggle
  (`packages/cli/src/chat/tui/modelAccessSelection.ts`) ends a fresh
  sign-in on `signedInEnabled`, the sentence the other three sign-in
  endings print.

## Open

1. **What a delegated child is called has four deciders.** The `label`
   input (`packages/harness/src/agent/runtime/delegation/inputFields.ts`)
   is documented as "its card's title and its run's name". The runtime
   (`packages/harness/src/agent/runtime/delegation/AgentTool.ts`) names a
   program's run after the program and a plugin agent's after
   `<plugin>:<name>`, ignoring `label`; `self()`
   (`packages/harness/src/tools/codemode/SelfTool.ts`) uses the parent's
   label. The script card
   (`packages/harness/src/shared/transcript/scriptStage.ts`) shows `label`
   first, the tool card
   (`packages/harness/src/shared/transcript/toolRowSections.ts`) shows the
   program's name or `label ?? agentName`, and the in-flight preview
   (`packages/harness/src/shared/tools/toolInputPreview.ts`) has no
   `agentName` case, so an unlabelled plugin-agent call previews its
   prompt. The call to make: either `label` names the run for every child
   kind, or the field's description says it titles the card only.
2. **Offset and limit are sliced three ways in the harness's tools.**
   `paginateToolListing` (`packages/harness/src/tools/formatting.ts`)
   shows the last entry for an offset past the end;
   `formatConversation`
   (`packages/harness/src/shared/transcript/conversationFormat.ts`)
   returns an empty page; `packages/harness/src/tools/grep.ts` slices
   itself. The first two answer one `offset` field of the executions tool
   (`packages/harness/src/tools/executions/toolInput.ts`). One past-the-end
   rule has to be chosen, and the three hints are model-facing wording.
3. **A failed record read becomes a rejection twice.** `deriveContinuation`
   (`packages/harness/src/agent/storage/continuation.ts`) and `refusalFor`
   (`packages/harness/src/agent/runtime/resumeRun.ts`) both branch on
   `unusableRowsReason`; only the first carries the cause on
   `unusableCheckpoint`. One reader needs the call on whether a resume's
   rejection carries it.
4. **The line that says how to check on a background run is written four
   times** (`packages/harness/src/agent/runtime/delegation/AgentTool.ts`,
   `packages/harness/src/agent/runtime/delegation/TaskTool.ts`,
   `packages/harness/src/tools/bash.ts`,
   `packages/harness/src/tools/codemode/backgroundScript.ts`), two of them
   identical after their first words. It is model-facing text: one builder
   changes what three tools print.
5. **Showing a folder in the file manager has two ports.**
   `openDirectory` on the window host
   (`packages/texra/src/controllers/session/openGuiWindow.ts`) and
   `revealPath` on the settings bindings
   (`packages/texra/src/controllers/settingsView/settingsHostBindings.ts`).
   The desktop opens a run's folder and selects the memory folder inside
   its parent; one verb means choosing which.
   Landed 2026-12-13: both are `openDirectory`, and the desktop opens the
   memory folder as it opens a run's.
6. **`texra setup` and the GUI's setup assistant start the same agent on
   different models.** The GUI
   (`packages/texra/src/controllers/onboarding/setupLaunch.ts`) picks a
   setup model and sends a first instruction; the terminal
   (`packages/cli/src/chat/tui/runChatTui.tsx`) uses the chat default and
   sends none.
7. **The list of models that can be enabled is built twice**
   (`packages/cli/src/runtime/models/enabledModels.ts`,
   `packages/texra/src/controllers/settingsView/modelSelection.ts`), with
   two sort orders.
8. Items 1 to 5 of the 2026-12-03 note are unchanged.

## Checked and declined

- **One name function under the script card, the tool card and the
  preview** before item 1 is decided: the script card shows the label as
  its title and the agent's name as a chip beside it, so the three sites
  do not print one fact today.
- **The terminal's tab title beside `sessionActivity`.** In service mode
  the terminal's view also holds other terminals' runs, so it reads its
  own root runs.
