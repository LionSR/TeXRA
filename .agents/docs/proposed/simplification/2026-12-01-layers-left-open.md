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
