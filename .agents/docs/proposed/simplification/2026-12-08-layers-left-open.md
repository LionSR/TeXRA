# Layers in the harness and at the host boundary: open items

Date: 2026-12-08
Status: proposed
Origin: the weekly core-and-architecture sweep's layers part. It asks four
questions: does an export of the harness's `shared/` have all its readers in
one other layer, is a host port the same code in every host, does a layer
only forward, and does the harness hold an app fact. It wrote notes on
2026-12-01 and 2026-12-08; this note replaces both, whose text is in git
history. Every item below was read against the tree at `825b3ab`. The
2026-12-08 scan found no rule that two or three hosts decide for
themselves, and no layer, method or module that only forwards.

## Open

1. **The extension hands its editor integration over twice.**
   `vscodeEditorIntegration` reaches the setup tools through the process
   layer's `editor` option (`packages/extension/src/extension.ts`, served by
   the setup plugin's layer in `packages/texra/src/tools/registry.ts`) and
   the settings body through the `editor` member of the settings bindings
   (`packages/extension/src/settingsView/SettingsViewProvider.ts`,
   `packages/texra/src/controllers/settingsView/settingsHostBindings.ts`).
   A plugin's services reach only the steps that pin it, so the settings
   body cannot read the plugin's service. One owner would serve the
   reference beneath every session, as the resources root is served, and
   have the setup plugin derive its capability from it. Decision: may a
   plugin read a process reference for its capability list?
2. **The shared transcript knows the tool names a delegated Claude Code
   reports.** `isEditLikeToolName`
   (`packages/harness/src/shared/tools/toolKind.ts`) accepts `edit` and
   `multiedit`, and any name containing `str_replace` or `text_editor`,
   beside the harness's own `edit_file`; the tool row sections
   (`packages/harness/src/shared/transcript/toolRowSections.ts`) read
   `old_string` and `edits[]` for the same calls. The proposal was that the
   app's agent-CLI plugin records the harness's canonical name for an
   external edit and the classifier keeps only the harness's names. That
   changes more than the classifier: an external `Read`, `Write` or `Bash`
   row would gain the harness's file and shell treatments, and the row
   header would read `edit_file` where it reads the vendor's `Edit`; it also
   changes the tool names stored on those rows. The plugin module the audit
   cited as the producer of those names is no longer in the tree, so first
   check which producer under `packages/texra/src/tools/agentCli/` still
   writes them; a name with no producer can leave the classifier without a
   decision. For the rest, the decision is how a delegated agent's call is
   labelled.

## Checked and left

### Host ports and per-host differences

- **The desktop's `runs` verbs are both no-ops** (`revealProgress`,
  `showRunView` in `packages/desktop/src/main/desktopHostRequests.ts`): its
  progress surface is always on screen. An optional member with a guard in
  the window body would trade the two stubs for a `?.` at three call sites.
- **The recorder is threaded through four layers on the desktop.**
  `HostDraftRequests` is made in `packages/desktop/src/main/index.ts` and
  handed down to the window body's ports. A process service would delete
  the threading, but the desktop makes it at that point of its shutdown
  order on purpose (a take stops after the sessions close and before the
  projects go), and a process layer is released after both.
- **The two GUI hosts' `openFile` verbs build over the process runtime**
  (`withProcessServices`, `packages/harness/src/effect/processLayer.ts`):
  the runtime decides the build's project environment, so changing it is
  the owner's call.
- **A window host's optional members** are the capabilities a window offers
  (`capabilitiesOf`), not stubs; the terminal attaches with `emit` alone.
- **`SetupPlatform`, `EditorIntegration` and `InlineComments`** are VS
  Code's capabilities, each gating its tools by `hostCapability`; the other
  hosts leave them out.
- **`openLocalSession(sessions, roots)`**: its callers pass the process's
  `Sessions`, but the terminal's memoized open is typed with no requirement,
  so reading `Sessions` from context would move a provision and delete
  none.
- **The settings bindings' `externalOpener`** is an object of one method
  where the window host takes the method; the test fakes assemble the
  object, so flattening it moves lines without deleting a concept.
- **What each host still does its own way, on purpose**: where the
  close-all finalizer sits in its teardown order; the sign-in flow (a
  progress notice and confirmation in VS Code, a browser-first copy-link
  sheet on the desktop); and the attention badge against the dock badge and
  notifications.

### Exports of `shared/` with readers in one layer

- **`withUnborn` and `grantSource`**
  (`packages/harness/src/shared/approvalBypassKind.ts`) are each read by one
  `agent/runtime/` module. Both build a grant source entry and so spell the
  parent edge; moving them puts that fact in two more files. They stay
  beside the grant source schema whose shape they fill.
- **Row-model reads only the runtime uses** (`freshRunState` and
  `isResuming` in `packages/harness/src/shared/session/runState.ts`,
  `consumedRow` in `packages/harness/src/shared/session/runFacts.ts`,
  `reportRecipients` in
  `packages/harness/src/shared/session/runRowReads.ts`): the layer order
  puts session rows and their reads in `shared/`, and
  `packages/harness/AGENTS.md` names these modules as their homes.
- **Per-kind row decisions read only by the store** (`edgesOf`,
  `pendingKeyOf`, `DISPLAY_ROW_TYPES` in
  `packages/harness/src/shared/schemas/sessionEvent.ts`): each is a switch
  with a case per row kind beside the union, so a new kind fails to compile
  where it is declared.
- **`toJsonValue`** (`packages/harness/src/shared/schemas/jsonValue.ts`) is
  read by agent modules in three directories; no one module owns it.
- **`escapeTextStrict`** (`packages/harness/src/shared/utils/xmlEscape.ts`)
  has one caller, but is a generic helper beside the two it builds on.
- **`packages/harness/src/shared/state/disabledTools.ts`**: the record's
  read is used by `skills/`, `agent/` and `tools/`, its seed and toggle by
  `tools/`; one record, one module.
- **The MCP tool-name format**
  (`packages/harness/src/shared/tools/toolDisplayName.ts`,
  `mcpServerOfToolName`): the parse half is read by `agent/` and `tools/`,
  the build half by the app through the public entry. It is the format of a
  name a person or plugin writes, read where it is resolved; one format
  keeps one owner.
- **Public exports one host reads** (`isScriptCall`,
  `formatConversationMessage`, `elideText` and `planSummaryLine` by the
  terminal, `decodingDefaultType` by the desktop): they are on the 0.x API,
  so moving them is a surface change, not a layer fix.
- **The transcript's display by tool name**
  (`packages/harness/src/shared/transcript/toolRowSections.ts`,
  `packages/harness/src/shared/tools/toolKind.ts`,
  `packages/harness/src/shared/tools/toolInputPreview.ts`) is the row model
  working as designed, with a stated card as its override.
- **Conditions that look alike but mean different things at their two
  sites**: `holder === 'here' && position !== 'ready'` in `acceptsFollowUp`
  and `runSection`, and `agent && !program && hasSavedSteps` in compaction
  and the follow-up.
- **`readsSkipped`** reads a typed error name a script also sees, not text.

### Wrappers that look like pass-throughs

Each of these makes a decision of its own, or deleting it would copy its
body to every caller.

- **`facts: (runId) => database.readRunRecord(runId)`**
  (`packages/harness/src/controllers/session/sessionStore.ts`): the lambda
  reads the member at call time. The store-fault support in the kernel
  suites replaces `readRunRecord` after the store is built, and two suites
  fail when the member is bound once.
- **`emitAppSignal` and `appSignalStream`**
  (`packages/harness/src/platform/appSignals.ts`): the first is the service
  accessor for its many call sites; the second subscribes when the stream
  starts, where `subscribeAppSignal` subscribes in the caller's scope
  first. Two lifetimes, and callers choose between them.
- **`globalStorageFsLayer`** (`packages/harness/src/platform/rootedFs.ts`)
  narrows the generic rooted layer to the one process-wide root; inlining
  it means exporting the generic one, so no name is removed.
- **`AppState.layer`** (`packages/harness/src/platform/interfaces.ts`): its
  members bind to a class-based store, and it adds the `changes` feed a
  supplied store does not have.
- **`heldRun`** (`packages/harness/src/effect/sessionReads.ts`) translates
  the registry's live run into the public vocabulary.
- **`classifyAgentError`**
  (`packages/harness/src/agent/runtime/agentErrorClassification.ts`)
  unwraps an aggregate to its primary failure before the failure is read.
- **`launchChildAgent`**
  (`packages/harness/src/agent/runtime/delegation/AgentTool.ts`) adds the
  call's span and the run-session provision.
- **`childRuns`** (`packages/harness/src/agent/runtime/ToolServices.ts`) is
  the plugins' one way into the runs; each member provides the picked
  session context.
- **`resumeRun` and `forkRun`**
  (`packages/texra/src/controllers/session/runActionPolicy.ts`) are shared
  by the GUI hosts and the terminal; each maps the session's errors to one
  request rejection.
- **`setOnboardingDeclined` and `setFirstRunDone`**
  (`packages/texra/src/controllers/onboarding/onboardingFunnel.ts`) keep the
  stored keys private to the funnel module.
- **`fromHost` and `openLink`**
  (`packages/texra/src/controllers/session/hostCallFailure.ts`): each wraps
  a host promise or opener once and tags the failure.
- **`undiciFetchThrough`**
  (`packages/harness/src/platform/defaults/longRunningModelTransport.ts`)
  carries the cast between undici's typings and the DOM typings, for two
  consumers.
- **The `'tasks.list'` handler**
  (`packages/texra/src/controllers/server/service.ts`) is a generator around
  `listTasks`; its span and `orDie` match the handlers beside it, so
  collapsing it would remove a trace span, not a layer.
- **`texra tasks start` decodes its own payload**
  (`packages/cli/src/commands/tasks.ts`) instead of with the launch config
  decoder: sharing it saves nothing and changes the wording of a failure
  that cannot happen.

### App facts in the harness

- **`OFFICE_EXTENSIONS`** (`packages/harness/src/utils/files/mimeUtils.ts`)
  and the read tool's PDF and image input are general media input, not a
  LaTeX fact.
- **`INTEROP_SKILL_DIRS`** (`packages/harness/src/skills/skillSources.ts`)
  and the `.claude-plugin` and `.codex-plugin` manifests are other agent
  tools' formats the harness reads for any app.
- **`packages/harness/src/tools/jsonRpc.ts` on the `./plugins` entry**: its
  one importer is the app's Lean server, but LSP framing over a child's
  stdio is general authoring surface.
- **Comments naming TeXRA's commands** (`texra history show`,
  `texra models enabled`, `texra config`) say who reads a value; they state
  no rule the harness follows.
