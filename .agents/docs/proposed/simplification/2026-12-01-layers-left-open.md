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
   Landed 2026-12-02: the member and its three calls are gone, `SessionHost`
   extends `HostInteractions`, `TuiHostInteractions` declares its own
   `dispose`, and the TUI suite closes the host it attached. The
   `SessionHandle` case that used the host's disposal as its hook into a
   closing session went with it: nothing outside the session runs in that
   unwind now.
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

## Layers that only forward

Scope: `packages/harness/src/effect/` with the session composition it reads
(`controllers/session/`), `packages/harness/src/platform/`,
`packages/harness/src/agent/runtime/` outside `loop/`, and
`packages/texra/src/controllers/`. Read against `main` at `cb2fa45`.

How it was searched: every function, method and object-literal member in
those trees whose body is one call (an AST scan, then each hit read in
full), every generator body of one statement, every export with one consumer
in the repo, every `build*`/`make*`/`create*` factory, and every re-export
(there are none in the area). Each candidate was read and its callers
counted with `git grep -w`, the path string included.

### Result

The area holds no forwarding layer, method or module. What the scan finds
is a wrapper that decides something (a provision, a span, an error mapping,
a default, a fixed private key) or an accessor whose callers would each
restate it. This agrees with the nine agent-SDK-readiness runs over
`agent/runtime` and `effect/` (the latest:
[2026-11-30](2026-11-30-agent-sdk-readiness-left-open.md)). Three local
aliases that only forwarded were inlined with this note:

- `hostRunActions.ts`: `view` and `runView`, each used once, went into
  `requireAction`.
- `onboardingFunnel.ts`: `getFirstRunDone` (two callers) is
  `Settings.state(state, FIRST_RUN_DONE_KEY)`, which is how the declined flag
  beside it was already read.
- `settingsHostBindings.ts`: `shown` (two callers) is
  `bindings.dialogs.notify`.

Nothing in the area needs a decision before it can be cut.

### Checked and left

Each of these looked like a pass-through. Each makes a decision of its own,
or deleting it would copy its body to every caller.

- `facts: (runId) => database.readRunRecord(runId)`
  (`packages/harness/src/controllers/session/sessionStore.ts:216`): the
  lambda reads the member at call time. The store-fault harness
  (`src/test-kernel/support/storeFaults.ts`) replaces `readRunRecord` on
  the borrowed `Database` after the store is built, and two kernel suites
  (`resumeRun.vitest.ts`, `chatSessionController.vitest.ts`) fail when the
  member is bound once as `facts: database.readRunRecord`. `blobs` binds
  once because no fault is set on it.

- `emitAppSignal` (`packages/harness/src/platform/appSignals.ts:175`):
  the service accessor for 20 call sites. Inlined, each site would spell
  `AppSignals.useSync(...)`.
- `appSignalStream` (`appSignals.ts:215`): the stream that subscribes when
  it starts. `subscribeAppSignal` subscribes in the caller's scope first.
  These are two lifetimes, and its callers choose between them.
- `globalStorageFsLayer` (`packages/harness/src/platform/rootedFs.ts:75`):
  it narrows `rootedLayer` to the one process-wide root. Inlining it means
  exporting the generic `rootedLayer`, so no name is removed.
- `withSessionFs` (`rootedFs.ts:108`): ten host call sites. It provides the
  rooted layer and removes `WorkspaceFs | StorageFs` from the requirements.
- `AppState.layer` (`packages/harness/src/platform/interfaces.ts:32`): its
  members bind to a class-based store, and it adds the `changes` feed a
  supplied store does not have.
- `withProcessServices` (`packages/harness/src/effect/processLayer.ts:101`):
  public SDK surface (`config/api-reports/`). It provides a runtime's cached
  context without a Promise edge.
- `heldRun` and `read` (`packages/harness/src/effect/sessionReads.ts:108`,
  `:177`): `heldRun` translates the registry's `LiveRun` into the public
  `HeldRun` vocabulary. `read` provides the session.
- `classifyAgentError`
  (`packages/harness/src/agent/runtime/agentErrorClassification.ts:14`):
  it unwraps an aggregate to its primary failure before `failureIn` reads
  it. Ten references.
- `resumeSubagentInBand` and `awaitChildRun`
  (`packages/harness/src/agent/runtime/delegation/childLaunch.ts:246`,
  `:145`): together they hold the awaited-call permit and compose the
  resume. Inlining the first means exporting the second, so no name is
  removed.
- `launchChildAgent`
  (`packages/harness/src/agent/runtime/delegation/AgentTool.ts:262`): it
  adds the `AgentTool.call` span and the run-session provision.
- `SessionRunRegistry.inSession` / `background` / `wakeTimer`
  (`packages/harness/src/agent/runtime/runRegistry.ts:244`): each provides
  the registry itself before it hands off to the session's fork.
- `childRuns` (`packages/harness/src/agent/runtime/ToolServices.ts:119`):
  the plugin door. Each member provides the picked session context, and this
  is the plugin's one way into the runs.
- `resumeRun` and `forkRun`
  (`packages/texra/src/controllers/session/runActionPolicy.ts:29`, `:44`):
  shared by the GUI hosts and the terminal. Each maps the session's errors
  to one request rejection.
- `setOnboardingDeclined` and `setFirstRunDone`
  (`packages/texra/src/controllers/onboarding/onboardingFunnel.ts:64`,
  `:72`): they keep the stored keys private to the funnel module.
- `fromHost` and `openLink`
  (`packages/texra/src/controllers/session/hostCallFailure.ts:75`, `:101`):
  each wraps a host promise or opener once and tags the failure.
- `undiciFetchThrough`
  (`packages/harness/src/platform/defaults/longRunningModelTransport.ts:102`):
  it carries the cast between undici's typings and the DOM typings, and it
  has two consumers.
- `'tasks.list'` (`packages/texra/src/controllers/server/service.ts:266`):
  a generator around `listTasks`. Its `handlers.*`-style span and `orDie`
  match the handlers beside it. Collapsing it would remove a trace span, not
  a layer.
- `buildSelectionItems`
  (`packages/texra/src/controllers/settingsView/modelSelection.ts:110`):
  one caller, but it is a phase that computes the rows, not a factory that
  forwards. Inlining it would undo a phase split, which the
  `LOOP-phase-split-long-functions` entry in
  `.agents/docs/refuted-candidates.json` treats as a separate question.
- `focused: () => ports.focus.now()`
  (`packages/texra/src/controllers/session/openGuiWindow.ts:369`): a port
  member whose receiver must not be lost.

### Leads outside this theme

- `prepareAgentDefinition({ config })`
  (`packages/harness/src/agent/runtime/AgentLaunchContext.ts:41`) takes a
  parameter object with one field at all six call sites. This is a data-shape
  cut (pass `config`), not a forwarder.
  Landed 2026-12-02: it takes the `config`; three call sites remained.

## App facts in the harness

The harness (`packages/harness/src`) was searched for app facts: LaTeX and
paper names, file extensions, TeXRA's name in logic, app plugin and tool
names, app setting keys and branches on an app's kind. The vocabulary lane
of the harness-general plan had already moved most of them; this sweep
landed three more:

- The usage log's wire (`log-usage-v2`: the host stamps, the `streamId`
  name for the run id, the edge contract) moved to the app's sender
  (`packages/texra/src/telemetry/UsageLogService.ts`); the harness gives the
  `UsageLog` port its own record (`UsageRecordSchema`, with `runId`).
- The `openFile` presentation event ("build and show it if the host can")
  lost its last emitter with the document pipeline (#15229); the event, its
  payload and the hosts' handlers went.
- Harness comments that described harness behavior through TeXRA's paths,
  tools and a deleted fact were rewritten, and the JSON-RPC suite left its
  `test/tools/lean/` folder.

### Left open

- **Landed (2026-12-01 evening sweep): `RETIRED_PLUGIN_FACTS` named the
  app's `theory/*` kinds.** The sweep's first cut read every unknown kind
  of a listed plugin as an earlier build's, which also caught a kind a
  _newer_ build added to that plugin (review on #15338). Now each plugin
  declares the kinds it retired (`Plugin.retiredFactKinds`), the tool
  table lists them as `retired` in `factKinds`, and `factKindOf` and
  `readTraceFacts` test against that list: the goal's `state` is the
  harness's (`GOAL_RETIRED_FACT_KINDS`), the theory plugin's `output` and
  `accepted` are the app's (`THEORY_RETIRED_FACT_KINDS`, which the trace
  viewer passes), and the harness set is gone.

- **A dead handler in the terminal chat.**
  `packages/cli/src/chat/tui/state/subscribeApprovals.ts:103` still maps
  `openFile: () => undefined` in `presentInTranscript`. It compiles (the
  object passes through `Object.freeze`, so no excess-property check runs),
  but the event no longer exists. The sweep stayed out of the TUI. Fix:
  delete the line and the comment's last sentence above it.
  Landed 2026-12-02: both are gone.
- **Claude Code's tool names in the shared transcript.**
  `isEditLikeToolName` (`packages/harness/src/shared/tools/toolKind.ts:58`)
  knows the names a delegated Claude Code reports (`edit`, `multiedit`) and
  provider variants (`str_replace`, `text_editor`), because the app's
  agent-CLI plugin records an external call as `claude:<its own name>`
  (`packages/texra/src/tools/agentCli/claudeAgentShared.ts:202`). The
  harness's own tools are `edit_file`. Proposed fix: the plugin records
  the harness's canonical name for an external edit, and the classifier
  keeps only the harness's names. That changes the tool names stored on
  those calls' rows, so it needs a decision first.

### Checked and left

- `ReadTool` and `mediaInput` read PDFs and images: general media input,
  not a LaTeX fact. `OFFICE_EXTENSIONS` (`utils/files/mimeUtils.ts`) is
  the same.
- `INTEROP_SKILL_DIRS` (`.agents`, `.claude`, `.codex`, `.gemini`) and the
  `.claude-plugin` and `.codex-plugin` manifests are other agent tools'
  formats the harness reads for any app.
- `RunIdentity.tool` examples (`codex`, `claude_code`) are data its
  producers set; nothing in the harness branches on them.
- `RETIRED_ROW_KINDS` keeps `output.produced` ("a document round's
  outputs"): a stored kind the registry lists by its spelling, never by
  meaning.
- `tools/jsonRpc.ts` on `./plugins`: its one importer is the app's Lean
  server, but LSP framing over a child's stdio is general authoring
  surface, as the harness-general plan's re-check says.
- `TOOL_RESULT_METADATA_FIELDS` names `diagnostics`: a generic field word,
  hidden from an MCP card's raw section, not the app's diagnostics tool.
- No harness identifier says `paper`; the one hit is a doc example in
  `utils/core/pathBasics.ts:71`. There is nothing to rename.
- Comments naming TeXRA's commands (`texra history show`,
  `texra models enabled`, `texra config` in `runRecords.ts`,
  `computeModelOptions.ts`, `stateSettings.ts`) say who reads a value; they
  state no rule the harness follows.
