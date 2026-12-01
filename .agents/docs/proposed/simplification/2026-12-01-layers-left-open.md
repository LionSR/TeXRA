# Layers: what the 2026-12-01 sweep left open

Date: 2026-12-01
Status: proposed

## The contract layer

The sweep asked of every function and constant exported from
`packages/harness/src/shared/` whether its production consumers all sit in one
other layer and it is neither a wire contract, a row schema or fold, nor a view
model the hosts share. Five such facts moved to the module that reads them:

- The runtime's half of the grant walk (`runPolicy`, `policyLimit`,
  `inheritedGrants`) to `agent/runtime/runApprovalQueue.ts`.
  `shared/approvalBypassKind.ts` keeps the grant schemas, `ancestry` and the
  reading every surface shares (`resolveBypass`, `runBypasses`). For
  `requests.ts` to read `runPolicy` from there, `decisionWrite`, the one
  reason `runApprovalQueue.ts` imported `requests.ts`, moved beside its one
  caller in `controllers/session/SessionRequests.ts`.
- `outcomeFromCause` to `agent/runtime/causeReading.ts`, beside `readCause`.
- `LocalRuntimeSource`, `TextChunkSource` and `textSince` to
  `controllers/session/sessionInputsLayer.ts`; `TranscriptSubscriptions`,
  which `RemoteSessionView` needs on the transcript entry, to
  `shared/session/sessionViewService.ts`. `shared/session/sessionSources.ts`
  is gone.
- `APP_STATE`, `REPO_STATE` and `WORKSPACE_STORES` to
  `controllers/session/appStateStore.ts`; `shared/session/valueFamily.ts`
  keeps the `ValueFamily` and `ValuesChange` types plugins declare against.
- `SKILL_CATALOG_MAX_SKILLS` to `skills/runtimeSkills.ts`, as a file-local
  constant.

No public export changed. What follows is left open.

### 1. `TOOL_RESULT_METADATA_FIELDS` and `diagnostics`

Both readers are the shared view model (`storedOutput` in
`packages/harness/src/shared/toolUse.ts`, `buildMcpSections` in
`packages/harness/src/shared/transcript/toolRowSections.ts:366`), so the set
is where it belongs. `diagnostics` (`shared/toolUse.ts:23`) is in no result
schema: a stored result decodes through `FinishedToolResultSchema`, whose
structs drop undeclared keys, so `storedOutput` never meets it. But
`buildMcpSections` also reads `ToolUseLog.output` for a card without a run
history (an agent-CLI child's `tool.end`, typed `Schema.Json` by
`ToolCardEndSchema`), and a `diagnostics` key there is hidden today.

Proposed: decide whether an external output's `diagnostics` key shows. If it
does, drop the entry and the two comments that describe it; if not, say on
the set that it guards external output, not a TeXRA result field.

### Checked and left

- **`withUnborn` and `grantSource`** (`shared/approvalBypassKind.ts`), each
  read by one `agent/runtime/` module. Both build a grant source entry, so
  each spells the parent edge (`parentId`), and moving them puts that fact
  in two more files: `npm run check:fact-spread` fails on it. They stay
  beside `ApprovalGrantSource`, whose shape they fill.
- **The row model and its folds read only by the runtime** (`nextAttempt`,
  `failedNext`, `attemptRequests` in `shared/session/inFlight.ts`;
  `freshRunState`, `isResuming` in `runState.ts`; `consumedRow`,
  `isInstruction` in `runFacts.ts`; `reportRecipients` in `runRowReads.ts`;
  `runsScript`, `programGrants` in `shared/schemas/runRecords.ts`). The layer
  order puts session rows and their folds in `shared/`, and
  `packages/harness/AGENTS.md` names these modules as their homes.
- **Per-kind row decisions read only by the store** (`edgesOf`,
  `pendingKeyOf`, `DISPLAY_ROW_TYPES` in `shared/schemas/sessionEvent.ts`,
  read by `controllers/session/databaseLayer.ts` and `projections.ts`). Each
  is a switch with a case per row kind beside the union, so a new kind fails
  to compile where it is declared.
- **`toJsonValue`** (`shared/schemas/jsonValue.ts`) is read by four agent
  modules in three directories (`runtime/`, `runtime/loop/`, `trace/`): no
  one module owns it.
- **`escapeTextStrict`** (`shared/utils/xmlEscape.ts`) has one caller,
  `agent/prompt/workspaceInfo.ts`, but is a generic helper beside the two it
  builds on.
- **`shared/state/disabledTools.ts`**: the record's read is used by
  `skills/`, `agent/` and `tools/`, its seed and toggle by `tools/`; one
  record, one module.
- **The MCP tool-name grammar** (`shared/tools/toolDisplayName.ts`): the
  parse half is read by `agent/` and `tools/`, the build half by the app
  through the public entry. One grammar keeps one owner.
- **Public exports one host reads** (`isScriptCall`,
  `formatConversationMessage`, `elideText`, `planSummaryLine`,
  `isUnreadable` and `APPROVAL_POLICIES` by the CLI, `decodingDefaultType` by
  the desktop): they are on the 0.x API (`config/api-reports/`), so moving
  them is a surface change, not a layer fix.
- **The reverse direction** (a view model in `shared/` recomputing a fact
  the runtime decides): none found beyond what the 2026-11-30 note and the
  2026-12-01 upkeep landed (`offeredGrant`, `ScriptCallView.stoppable`,
  `runBypasses` in `RunHeader.ts`).

## Host ports

The part over the boundary between the host-agnostic layers and the three
hosts (the harness's platform ports, the app's host tables in
`packages/texra/src/controllers/`, and the hosts' non-UI code) asked, of
each port: is every host's implementation the same code, is its one
implementation the default, does a host capability reach agnostic code some
other way, and is any member stubbed by every host but one. It landed: the
desktop's preview and diff hosts read the caller's filesystem instead of
holding the process runtime for it (and `createDesktopWindowHost` stopped
taking the runtime); `openNodeWorkspaceRoots` reads the process's
`StateStores` and `AppState` from context instead of from its two callers;
the progress reveal moved from `HostRunActionPorts` into `openGuiWindow`
(the terminal's stub went, and `createHostRunActions` is a plain function);
and the app-signal notes that named a deleted `documents/accepted` fact and
a launcher approval snapshot. What it found and did not land:

1. **`HostInteractions.dispose` has no production caller in the harness.**
   The public `session.attach` takes a `SessionHost`
   (`Omit<HostInteractions, 'dispose'>`) and attaches `overlay(host)`
   (`packages/harness/src/effect/requestAnswerer.ts:236`), which copies only
   `emit` and `approvalPromptsUnavailable`. So the three `dispose?.()` calls
   in `packages/harness/src/agent/runtime/HostInteractions.ts` (`:214`,
   `:262`, `:295`) reach a host only when a suite calls
   `attachInteractions` directly (`src/test-kernel/cli/TuiApprovalRetry.vitest.ts:113`).
   The terminal chat disposes its own host
   (`packages/cli/src/chat/chatSessionController.ts:298`). Proposed: delete
   the member and its three calls, `SessionHost` extends `HostInteractions`,
   `TuiHostInteractions` (`packages/cli/src/chat/tui/state/subscribeApprovals.ts`)
   declares its own `dispose`, and the TUI suite closes the host it
   attached. Left because the TUI declaration is in `packages/cli/src/chat/tui`,
   outside this part's charter.
2. **The desktop's `runs` verbs are both no-ops.** `GuiWindowHost.runs`
   (`revealProgress`, `showRunView`) does something only on the extension;
   the desktop answers both with `Effect.void`
   (`packages/desktop/src/main/desktopHostRequests.ts:120-121`), its progress
   surface always being on screen. An optional member with a guard in
   `openGuiWindow` would trade the stubs for a `?.` at three call sites;
   not taken.
3. **The extension hands its editor integration over twice.**
   `vscodeEditorIntegration` reaches the setup tools through
   `texraProcessLayer({ editor })` (`packages/extension/src/extension.ts:159`,
   served by the setup plugin's layer, `packages/texra/src/tools/registry.ts:219`)
   and the settings body through `SettingsHostBindings.editor`
   (`packages/extension/src/settingsView/SettingsViewProvider.ts:122`). A
   plugin's services reach only the steps that pin it, so the settings body
   cannot read the plugin's `EditorIntegration`. One owner would serve the
   reference beneath every session (as `ResourcesRoot` is) and have the setup
   plugin derive its capability from it; that changes where the plugin's
   service comes from, so it needs a decision on whether a plugin may read a
   process reference for its capability list.
4. **The recorder is threaded through four layers on the desktop.**
   `HostDraftRequests` is made in `packages/desktop/src/main/index.ts:145`
   and handed through `openDesktopWindow`, `openProjectBindings` and
   `openGuiWindow`'s ports; the extension makes its own in
   `ProgressViewProvider.make`. A process service built in
   `texraProcessLayer` would delete the threading, but the desktop makes it
   at that point of its shutdown order on purpose (a take stops after the
   sessions close and before the projects go), and a process layer is
   released after both.

Checked and left:

- The two hosts' `openFile` verbs still build over the process runtime
  (`withProcessServices` in `desktopHostRequests.ts:113` and
  `ProgressViewProvider.ts:249`): item 1 of the 2026-11-29 evening note's
  "GUI hosts", an owner's call because the runtime decides the build's
  `ProjectEnvironment`. The desktop's remaining `runtime` plumbing through
  `openProjectBindings` and `createDesktopHostRequests` exists for it alone.
- `WindowHost`'s optional members are the capabilities a window offers
  (`capabilitiesOf`), not stubs; the terminal attaches with `emit` alone.
- `SetupPlatform`, `EditorIntegration` and `InlineComments` are VS Code's
  capabilities, each gating its tools by `hostCapability`; the other hosts
  leave them out.
- `LinkPolicy.drainProgress` is the desktop's startup progress; the other
  hosts have no surface for it.
- `openLocalSession(sessions, roots)`: its callers pass the process's
  `Sessions`, but the CLI's memoized open is typed with no requirement, so
  reading `Sessions` from context would move a provision rather than delete
  one.
- `SettingsHostBindings.externalOpener` is an object of one method where
  `GuiWindowHost` takes the method; the fakes in
  `src/test-kernel/support/fakeUiPorts.ts` assemble the object, so flattening
  it moves lines without deleting a concept.
- Context references with a hand provision of their default: none found
  (`ProjectEnvironment`, `LaunchKeys`, `HostSkillSources`, `OtherProjects`,
  `LabelsRootRuns`, `ResourcesRoot` and `HostTelemetrySwitch` are each
  provided with a real value).
