# Storage, errors and stop paths: one vocabulary per fact

Date: 2026-11-03
Status: accepted (owner, 2026-11-04)
Origin: the deeper pass the owner asked for after
[fewer processing options](./2026-11-03-fewer-processing-options.md), over the
SQLite and storage layer, error definitions and catch sites, interruption and
stop, and the model-call failure path. Surveyed on `main` at `b411a6d`. The
rule is the same: an option, a mode literal, an error kind or a reason value is
a decision; one nothing branches on is a name, not a decision, and one decided
in several places has no owner. The settled constraints this note works
inside: the catch budget's seven planes and its rejected findings
(`.agents/docs/implemented/architecture/2026-06-10-error-pipeline-and-ownership.md`),
and the stop and liveness rules
(`.agents/docs/implemented/architecture/2026-10-02-durable-harness.md`,
`.agents/docs/implemented/architecture/2026-09-20-single-owner-liveness-and-one-fold.md`).

## 1. Storage: modes that are booleans, branches nothing reaches

| Item                              | Where                                                                                                               | Evidence                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `databaseLayer(mode)`             | `packages/harness/src/controllers/session/databaseLayer.ts:188-240` (was `Database.ts`)                             | Done 2026-11-19 with the global store's own layer: three values (`persistent`, `existing`, `ephemeral`), each with a producer, read as `create` (`mode !== 'existing'`) and as in memory or held exclusively (`mode === 'ephemeral'`); `storeSchema.ts` reads no mode, only whether the file is `IN_MEMORY_STORE`. Was four values with `global`, re-mapped and branched on again in `storeSchema.ts`.                |
| `Database.readAggregate` `types?` | `Database.ts:835-836`, SQL at `:315-317` (now `databaseLayer.ts`)                                                   | Done (2026-11-04): `types` is required and the untyped `aggregate` statement is deleted; the session-store suite and the desktop lifecycle E2E pass every row type.                                                                                                                                                                                                                                                   |
| `DeletionMode`                    | `packages/harness/src/shared/session/database.ts:49`                                                                | Done by 2026-11-17: the type has no reference left. `single` \| `bulk` \| `automatic`, read once as `mode === 'single'` (`Database.ts:533`). A boolean.                                                                                                                                                                                                                                                               |
| Transaction `gated`               | `databaseLayer.ts`, `globalDatabaseLayer.ts`                                                                        | Done by 2026-11-17: a transaction takes no mode and no `gated` flag; only a write on the global store runs the gate first (since 2026-11-19 in that store's own layer, `globalDatabaseLayer.ts`, `transact`), and `releaseClaims` is gone. A fourth axis beside `'read' \| 'write' \| 'derive'`; `gated: false` has one caller (`releaseClaims`, `:986`), `'derive'` one (`:560`).                                    |
| Row upcast machinery              | `packages/harness/src/shared/schemas/rowVersions.ts:123-270`, `controllers/session/rowCodec.ts:128-170,295,325-327` | Done (2026-11-05): `RowKind.upcast`, `FactKind.upcasters`, `TraceFactKind.upcasters`, `pluginFactFloor` and the per-row loops are gone; a row reads at its kind's version (`rowRefusal`), an earlier build's below it.                                                                                                                                                                                                |
| The global database               | `packages/harness/src/controllers/session/globalDatabaseLayer.ts`                                                   | Partly done 2026-11-19: `globalDatabaseLayer` serves the values and the input history over its own connection, with no tool table, row reader or projection, and `Database` has no `inputHistory`. Landed 2026-11-21: the two stores have two DDL lists and two stamps (`GLOBAL_SCHEMA`, `PROJECT_SCHEMA` in `storeSchema.ts`); see `.agents/docs/implemented/simplification/2026-11-15-global-store-values-only.md`. |
| `ValueFamily.deletable`           | `packages/harness/src/shared/session/valueFamily.ts:24`                                                             | Done (2026-11-05): the field and the `Deletable` type parameter are gone; any family's `modify` may answer `undefined`.                                                                                                                                                                                                                                                                                               |
| Two version gates on values       | `currentValues.ts:65-67` and `rowCodec.ts:377`                                                                      | Done (2026-11-05): the per-read check is gone; `storeGate` over `stored_kind` is the one gate. The `current_value.version` column, then written and never read, went with schema 105 (2026-11-10).                                                                                                                                                                                                                    |
| Busy and lock handling            | `globalDatabaseLayer.ts`, `databaseLayer.ts`, `storeSchema.ts`, `storeAside.ts`                                     | Done 2026-11-19: the busy policy is the global store's alone (a 5 s driver timeout while the file is prepared, then the one retry schedule in `storeAside.ts` on its reads and writes); a project store, held exclusively, opens with no wait and retries nothing, and the probe (`storeOpenElsewhere`) asks with `busyTimeout: 0` because a refused lock is its answer.                                              |

**Proposal.** `databaseLayer({ file, create })` with WAL derived from
`file === null`; `types` required and the untyped SQL deleted; `DeletionMode`
a boolean named for what it allows; `gated` folded into a `'release'`
transaction mode; the upcast fields and their loops deleted until a first
upcaster exists ("readable iff `stored === version`"); a `ValuesStore` layer
(current values plus input history) split from the event `Database` and the
global database opened on it; `deletable` a phantom type or gone; one value
gate; one busy policy table in `storeAside.ts` that every statement goes
through.

**Give up.** Nothing. Each deleted value has one producer value or none.

## 2. Storage: one classifier for a run that cannot be read

Four predicates, five fallbacks and a second write path answer "this run's rows
cannot be read":

- `unloadable` (`packages/harness/src/shared/session/runHistory.ts:161-167`),
  a direct `instanceof` on `DatabaseRowCorrupt | DatabaseRowEarlier`;
  `earlierBuildRefusal` (`packages/harness/src/agent/storage/resumability.ts:26-33`),
  which walks the cause chain; `rowReader.ts:205-208,316-320`, which tags
  `'earlierBuild' | 'damaged'` into the runtime state; and
  `runRecords.ts:304-310`, the only `catchTag('RunHistoryRefused')`, which
  turns it into `DatabaseReadFailed`.
- On failure each caller chooses differently: a view scan
  (`packages/harness/src/agent/storage/runRecords.ts:152-158`), "child failed"
  (`:171-177`), "no usage" with a log (`:236-241`), `{kind:'unreadable'}` then
  back into a failure (`resumability.ts:47-57,89-92`), skip the run
  (`packages/harness/src/agent/storage/runListing.ts:108-113`).
- `finalizeRun` ends an unloadable run by writing `append(beside)` raw
  (`packages/harness/src/agent/storage/runLifecycle.ts:278-282`), beside the
  `RunCell.append` path (`:273`) that `runHistory.ts:174-181` calls the only
  writer.
- `factKindOf` (`rowCodec.ts:341-364`) and `readTraceFacts`
  (`packages/harness/src/shared/schemas/traceDocument.ts`) implement
  the same four version branches.
- "The store is missing" is decided two ways: `readSessionView.ts:53-69`
  (absence, SQLite 14, then `fs.exists`) and `storeOpenElsewhere`'s
  three-value result of which each caller reads one value
  (`projectDatabase.ts:100,151`). A third, `openStore`'s read-only probe
  (`cannotOpen || isDamaged` means create), is deleted.

**Proposal.** One `classifyRunRead(cause): 'corrupt' | 'earlier' | 'io'` in
`shared/session`, used by all four sites; each caller states its fallback
against those three values and no other. The raw end write becomes an
explicit `RunCell` mode or is documented on `RunCell` as the one exception.
`factKindOf` moves beside `pluginFactFloor` and both readers call it. One
`probeStore(path): 'absent' | 'damaged' | 'held' | 'free'`.

_At `c78e9f9` (2026-11-17): the classifier exists as `runReadRefusal`
(`packages/harness/src/shared/session/runHistory.ts:150-165`:
`'earlierBuild' | 'damaged' | 'unusable'`, walking the cause chain), and
`resumeRun.ts`, `resumability.ts`, `runLifecycle.ts` and `HistoryQuery.ts`
call it; `unloadable`, `earlierBuildRefusal` and `runRecords.ts` are gone.
`rowReader.ts` still marks a run earlier or damaged as it decodes
(`:259,351`). The raw end write is documented on `RunCell` as the one
exception (`runHistory.ts:179-184`). Still open: `factKindOf`
(`rowCodec.ts:344-365`) and `readTraceFacts` (`traceDocument.ts:60-93`)
still write the version branches twice (`pluginFactFloor` is gone; refused
on 2026-11-19 as `STORE-fact-version-one-reader` in
`.agents/docs/refuted-candidates.json`: the two readers share the four cases
and none of the outcomes, so a shared classifier adds a helper and a
four-literal union and removes no branch), and
"the store is missing" is still decided in `readSessionView.ts:43-57` and
by `storeOpenElsewhere`, whose callers each read one value
(`projectDatabase.ts:130,181`); `probeStore` is not built. The callers'
fallbacks were not re-read._

**Give up.** Nothing observable; the fallbacks keep their behaviour and lose
their private predicates.

## 3. Errors: kinds nothing branches on

The error-pipeline note already rules that a terminal kind ships only with a
verified producer. The same holds for a consumer: a literal nothing branches
on is a message, and belongs in `message`.

- **`ModelError.kind`** (`packages/llm/src/errors.ts:86-98`), 11 values.
  Outside `retryableByDefault`, five are branched on; `authentication`,
  `rate-limited`, `observation-deadline`, `unsupported` and
  `malformed-output` (about 70 producers between them) are not.
  `rate-limited` is exactly `status === 429` (`packages/llm/src/api/verdict.ts:305`)
  and `quota-exhausted` exactly `quota !== undefined` (`:303,356`); auth is
  decided from the status, not the kind, at
  `packages/harness/src/agent/runtime/run/invocation.ts:157` and
  `packages/harness/src/shared/schemas/errors.ts:131-140`.
- **`AgentErrorKind`** (`packages/harness/src/shared/schemas/runRecords.ts:49-58`):
  `AGENT_ERROR_OUTCOME` went with the `abort` kind (#14641);
  `agentErrorPresentation` had four identical branches (since reduced to
  two, and on 2026-11-25 inlined into `presentAgentFailure`,
  `packages/harness/src/agent/runtime/HostInteractions.ts`). The
  "missing key" fact travels `RouteUnavailable.reason` →
  `ProviderErrorClassification.kind` → `AgentErrorKind`, three spellings;
  `RouteUnavailable.reason: 'unavailable'` has seven producers and no branch.
- **Reason unions with unbranched values**: `RunHistoryInconsistent.reason`
  (`packages/harness/src/shared/session/runState.ts:77-82`: four of five
  values produced, only `mismatched-delivery` read, `RunHistory.ts:257`);
  `RunHistoryRefused.reason 'unsafe-endpoint'`; `HistoryQueryRefused.reason`
  (`not-a-read`, `result-too-large`); `AgentCustomizeRefused.reason`;
  `SecretsFailed.reason` (`packages/llm/src/providers/credentials.ts:37`,
  neither value read); `TaskRecordsFailed.reason`; `WindowCallFailed.reason`;
  `PromptFailed.reason` (`packages/texra/src/hosts/uiHosts.ts:98`, a one-literal
  union); `SubscriptionOAuthError.kind` (`packages/llm/src/oauth/subscriptionOAuthError.ts`,
  read only through `needsReauth`).
- **`ProviderError.userRetryable`** (`packages/harness/src/shared/schemas/errors.ts:68-75`)
  is required, documented as gating the retry UI, and read by no host.
- **Tagged classes with no discriminator**: of 149 `TaggedError` classes
  across the five packages, about 58 have no production `catchTag`,
  `_tag ===` or `instanceof`, and 24 carry only `message` and `cause`. About
  20 sites build `new X({ message: toErrorMessage(cause), cause })`, adding a
  tag nothing reads (`packages/texra/src/controllers/session/hostCallFailure.ts:36`
  is the shape). Clusters of one failure under several names: thirteen
  "host capability failed", thirteen "unreadable", twelve "refused", six
  "unavailable"; `LeanFileReadError` re-wrapped 1:1 into `LeanFileUnreadable`
  (`packages/texra/src/tools/lean/direct/leanServerPool.ts:515-518`);
  `DeviceCodeExpired` and `DeviceCodeTimedOut`; `CliResourcesNotFound` and
  `DesktopResourcesNotFound`; `ScriptCpuExhausted`, `ScriptMemoryExhausted`
  and `ScriptTimedOut` whose three handlers are identical
  (`packages/harness/src/tools/codemode/ScriptTool.ts:303-305`).

**Proposal.** Delete each kind or reason value with no branch and move its
text into `message`; `ModelError` keeps `retryable`, `scope`, `status` and
`quota` as the decided facts and the kinds that are branched on. The run
record carries `ModelError.kind` or `RouteUnavailable` directly, deleting the
two re-spelled unions. `AGENT_ERROR_OUTCOME` and `abort` are gone
(#14641).
`userRetryable` is wired to the retry panel or deleted. One tagged error per
host edge (`HostCallFailed` with the capability as a field), one
`ScriptLimitExceeded { limit }`, and the 1:1 re-wraps gone: the dead-code
ratchet shrinks by the deleted classes.

_Done 2026-11-05: `ScriptLimitExceeded` replaces the three script-limit
classes, and the Lean read raises `LeanFileUnreadable` itself
(`LeanFileReadError` is gone)._

_Done 2026-11-06: `ModelError.kind` is six values, each with a reader
(`unsupported` is `invalid-request`; `rate-limited`, `quota-exhausted`,
`malformed-output` and `observation-deadline` are their status, `quota`
and the kind they defaulted like; `authentication` stays, read by the
once-per-invocation token renewal). `RouteUnavailable.reason` is a
`missingApiKey` flag, the one fact read; `SecretsFailed.reason` and
`PromptFailed.reason` are gone (no reader; one value). `userRetryable`
went with #14655. Checked and kept, each with a reader:
`HistoryQueryRefused.reason` (`rejected` branched in the executions
query), `AgentCustomizeRefused.reason` (`exists` in the settings
commands), `WindowCallFailed.reason` (mapped onto the diagnostics read's
own), `RunHistoryInconsistent.reason` (`mismatched-delivery` through
`RowRejection`), `SubscriptionOAuthError.kind` (`needsReauth`); and
`isTransientHttpStatus` beside `isRetryableStatus`, whose 409 difference
is documented at the first._

_Done by 2026-11-17: `AgentErrorKind` and `ProviderErrorClassification`
are gone; a run's error is `classifyAgentError`'s `{ kind: 'model',
failure }` or a plain kind (`shared/schemas/runRecords.ts:116-120`), and
`agentErrorPresentation` has two branches, the missing key read from the
route failure's `missingApiKey`. `TaskRecordsFailed` carries no `reason`.
Still open: no `HostCallFailed`
(`hostCallFailure.ts` is still the shape), and the pairs
`DeviceCodeExpired`/`DeviceCodeTimedOut` and
`CliResourcesNotFound`/`DesktopResourcesNotFound`._

_Done 2026-11-19: `RunHistoryRefused.reason` is optional and has the three
values `runReadRefusal` reads (`unprepared-history`, `inconsistent`,
`foreign-protocol`: the stored rows cannot be used). `unsafe-endpoint` and
`not-owner` were produced and read by nothing; each is the refusal's
`detail` now, on a refusal with no reason._

_Also 2026-11-19: the two pairs were already one each: a device code
that runs out is one `SubscriptionOAuthError` of kind `expired`
(`packages/llm/src/oauth/deviceAuthorization.ts`), and a host's missing
resources one `ResourcesNotFound`
(`packages/texra/src/controllers/texraProcessLayer.ts`), which both hosts
raise. A second tag no production code reads is gone where its
subsystem already had one: `PluginAgentUnread` is `AgentScanError`,
`AgentsMdUnread` is `PromptRenderFailed`, `ParentRunClosed` is
`RunOpenRejected` (now in
`packages/harness/src/agent/storage/runLifecycle.ts`),
`MediaInputFailed` is `MediaConversionFailed`; and two host capabilities
raise `HostFailed` with the member's name: the setup command adapter
(`SetupCommandFailed` is gone) and the export's format pick, whose 1:1
re-wrap into `TranscriptExportFailed` is gone with
`transcriptExportFailure.ts`. Checked and kept, each read by a branch:
`TerminalRunFailed.reason`, `DiagnosticsReadFailed.reason`,
`VscodeCommandRefused.reason` (`not-registered` in `compareFiles.ts`), the
Lean tags (read in `catchTag` arrays), the GitHub client's four, and the
six "unavailable" (each caught by its tag). Kept as each subsystem's one
error, with no sibling to fold into: `AudioRecorderError`,
`CliPromptFailed`, `JsonFileFailed`, `EditorPaneError`,
`ChatExportInputUnreadable` (the tag over a port declared `Error`), and
the `Effect.try` wrappers logged where they are raised
(`ChildNotKilled`, `HomeDirectoryUnresolved`,
`SkillDirectoryUnverified`, `CredentialFileUnchecked`)._

_Done 2026-12-12 (`WindowCallFailed`, `TaskRecordsFailed`,
`SettingsRequestFailed` and `ApiKeyPromptFailed`, the host-edge and service
error kinds the earlier note left open pending open PRs): `HostCallFailed`
(`controllers/server/hostCalls.ts`) is the service's one host-edge error.
`WindowCallFailed` (`hostWindows.ts`), the service-side twin that `ask`
raised when no window was open, a window did not answer in time, or it went
before replying, is gone: `ask` fails with `HostCallFailed`, whose three
editor consumers already read only `.message`. `TaskRecordsFailed`
(`protocol.ts`), field-identical to `TaskFailed` and with nothing branching
on it, is gone: the `records.*` procedures fail with `TaskFailed`, as every
other `session.*`/`task.*` read already does (a wire change, so
`PROTOCOL.digest` moves; the hello and stop shapes are unchanged and the
retire-on-upgrade path handles the boundary). Kept as each subsystem's one
error, with no sibling to fold into: `SettingsRequestFailed` (the settings
view's and its commands' one error, about ten producers across
`controllers/settingsView/`) and `ApiKeyPromptFailed` (the api-key-retry
controller's one error, a port's declared channel read by the CLI and the
progress controller). Refused: inlining `isRpcClientError`
(`serviceSession.ts`) through `Effect.catchTag`, as `sessionTransport.ts`
does — `callService` is generic over its error `E`, so `catchTag` cannot
narrow the union and the handler's argument types as
`RpcClientError | { _tag: unknown }`; the type guard is load-bearing there._

**Give up.** Catching a failure by a name nobody catches it by.

## 4. Errors: one classifier per question

| Question                 | Deciders                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Is this 401/403          | `authOrRejectionKind` (`packages/llm/src/errors.ts:227`), `oauthTokenErrorKind` (`packages/llm/src/oauth/oauthRequest.ts:53`), GitHub `classifyFailure` (`packages/texra/src/tools/github/githubClient.ts:96`), `packages/harness/src/agent/runtime/modelAccess/planQuotas.ts` (`askEndpoint`), `isCloneAuthError` (`packages/texra/src/latex/overleafClone.ts:266`)                                                                                                                                                                                                                                                                                                                                                                               |
| Is this retryable        | `ModelError.retryable`, `notRetryable` (`verdict.ts:269`), `offersRetry` (`packages/harness/src/common/errors/sdkError/providerErrorFormat.ts:150`), `userRetryable`; `unsent` forces "no offer" twice (`failureInfo.ts:37`, `invocation.ts:288`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Transient HTTP status    | `isRetryableStatus` (`packages/llm/src/errors.ts:142`), `isTransientHttpStatus` (`packages/harness/src/utils/core/httpStatus.ts:14`, the 409 split documented), an inline `status >= 500` (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts:287`), a hand-rolled loop with its own error pair (`packages/texra/src/latex/arxivProcessor.ts:206-245`) beside `retryTransientFetch` (`packages/harness/src/tools/timeouts.ts:53`)                                                                                                                                                                                                                                                                                                                  |
| Is this an abort         | none in the harness since #14641 deleted `isUserAbort` (a stop is fiber interruption); the boundary signatures, inline `name === 'AbortError'` at `packages/llm/src/api/googleInteractions.ts:232` and `arxivProcessor.ts:419`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Is nothing there         | `meansAbsent` (eleven of the twelve inline `NotFound` checks now call it: done; `packages/cli/src/commands/clone.ts:82` keeps NotFound-only on purpose, since its destination under a regular file cannot be created and stays unreadable); still inline: NotFound-only `Effect.catchReason` at `packages/cli/src/runtime/platform/initConfig.ts:50,103` and `packages/cli/src/runtime/workflowOutput.ts:112`, and `Effect.catchReasons` at `packages/texra/src/housekeeping/artifactFiles.ts`, which counts every `BadResource` as absent (`ELOOP` included), broader than `meansAbsent`; EACCES-as-absent decided at `packages/harness/src/platform/defaults/workspaceStorage.ts:37` and `packages/harness/src/utils/system/nodeWorkspace.ts:28` |
| Walk a cause chain       | `causeChain` in `packages/harness/src/utils/errors/errorMessage.ts:7` and `verdict.ts:211`; `toErrorMessage` in the harness and `packages/llm/src/oauth/support.ts:4`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Unwrap a `PlatformError` | fifteen hand-written `reason.cause` unwraps (`jsonStore.ts:25`, `nodeProcesses.ts:58`, `execUtils.ts:277`, `arxivProcessor.ts:92,573`, `clone.ts:85,106`, `doctor.ts:196`, …)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Word a used-up plan      | `usedUpPlanMessage` and `quotaFallbackMessage` (`providerErrorFormat.ts:89,116`) and again `modelFailureText` and `quotaFallbackNoticeText` (`packages/texra/src/ui/copy/modelAccess.ts:71,98`); the harness wording is `ProviderError.message` (`providerErrorOf`), stored on the run's error rows and read wherever no app copy words the classification (an embedder, a child's result to its parent)                                                                                                                                                                                                                                                                                                                                           |

**Proposal.** One decider per row: `ModelError.kind` is the auth fact and
the harness re-reads no status (`isCredentialRetryFailure` and `getExhaustionReason` are gone since #14655: the credential move is decided over llm's `quota` before it is recorded, and a subscription token is renewed once on any authentication failure); `offered` is computed once in
`failureInfo`; the arXiv loop and the ChatGPT revoke use the existing
transient helpers; `toErrorMessage`
unwraps `PlatformError` once and the fifteen sites delete their copy; the harness
imports llm's `toErrorMessage` and `causeChain` once llm has a browser-safe
entry (the harness depends on `@texra-ai/llm`, so llm cannot import the
harness's), not both; the plan wording has one owner, the
UI's, and the harness copies go.

_Done 2026-11-06 (first part): `toErrorMessage` walks a `PlatformError`'s
and a `SqlError`'s `reason.cause`, and the nine hand unwraps are gone;
the three `NotFound`-only catches and the housekeeping `BadResource`
catch read `meansAbsent`; the ChatGPT revoke retries by llm's
`isRetryableStatus`. Kept with their reasons: `isTransientHttpStatus`
beside `isRetryableStatus` (the 409 difference is documented); the plan
wording in the harness (`ProviderError.message`, stored on the run's
rows and read by an embedder and a child's parent) beside the app's
copy, which words the same facts for its surfaces; llm's own
`causeChain` and `toErrorMessage`, since the harness's browser-safe
entries cannot take llm's._

_At `c78e9f9` (2026-11-17): `offersRetry` is gone and `offered` is
computed once, in `packages/harness/src/agent/runtime/ModelInvoker.ts:672-675`
(`unsent` read there only). The arXiv download retries with Effect over
`isTransientHttpStatus` (`packages/texra/src/latex/arxivProcessor.ts:199-215`).
The plan wording's names moved: the harness words a failure with
`modelFailureMessage` (`packages/harness/src/shared/schemas/errors.ts:119`),
the app with `modelFailureText` (`packages/texra/src/ui/copy/modelAccess.ts:108`).
Still open: the 401/403 question has five deciders (`packages/llm/src/errors.ts:229`,
`packages/llm/src/oauth/oauthRequest.ts:58`, `githubClient.ts:113`,
`planQuotas.ts` (`askEndpoint`), `overleafClone.ts:212`)._

_Done 2026-11-19: `isAuthFailureStatus` (`packages/llm/src/errors.ts`,
public in `@texra-ai/llm`) owns the 401/403 fact; `authOrRejectionKind`,
`oauthTokenErrorKind` (a rejected grant: 400 or that), the GitHub client's
`classifyFailure` and the subscription usage service read it. Kept:
`isCloneAuthError` in `overleafClone.ts`, which reads git's own wording on
exit 128, not a status._

**Give up.** Nothing observable.

## 5. Stop and interruption: one answer to "did it stop or fail"

- **Nine deciders.** `outcomeFromCause`
  (`packages/harness/src/shared/schemas/run.ts:27`) is the named owner;
  `endRun` (`packages/harness/src/agent/runtime/AgentRunLifecycle.ts:325-341`)
  re-derives it by hand and says so in a comment; `endChildLoop`
  (`packages/harness/src/agent/runtime/childRunLoop.ts:776-781`) asks again;
  `writeEnd` (`:712`) re-reads `stopCause`; `isTurnInterrupted` turns a `CANCELLED` report into
  `Effect.interrupt` (`childRunLoop.ts:605-606`, a value turned into an
  interruption); `runLaunchGuard.ts:96,101`, `sessionDescription.ts:215-217`,
  `executeCli.ts:472` (`hasInterruptsOnly`) and
  `runRegistry.ts:235-238` each ask again. Three sites re-raise a bare
  `Effect.interrupt` that drops finalizer failures (`invocation.ts:216`,
  `ModelInvoker.ts:319-320`, `compaction.ts:209-211`).
- **`StopCause`** (`packages/harness/src/agent/runtime/runs.ts:84`) is
  `'user' | 'shutdown' | 'released'`; `'released'` is the default argument of
  `interrupt` (`packages/harness/src/agent/runtime/runRegistry.ts:459`), ranks
  below a reason in `markStopped` (`:569`), and is the one cause `endRun`
  records with no `run.end.reason` (`AgentRunLifecycle.ts:109`); the `closed`
  halt reason is gone (#14641).
- **Ten functions stop a run**: `stop`, `interrupt`, `terminate`, `stopAll`,
  `stopEnd` (written from `stop` and again from `start`'s resume body,
  `runRegistry.ts:293-295,484`), `dispose`, `rootRun`'s `Fiber.interrupt`
  (`rootLaunch.ts:156`, no stop record), `session.start`'s `onInterrupt`
  (`effect/sessionPrograms.ts:177`), `executeCli.ts:348` (no stop record), and
  `awaitInBand`'s own three-branch stop
  (`delegation/inBandSubagentRun.ts:354-371`). `SessionRequests.ts:335-355`
  and `ExecutionsTool.ts:485-492` are the same sequence; `RunStop.accepted`
  has one consumer.
- **`RunStopOptions.detachActiveChildren`** was `optional(NullOr(Boolean))`
  on the wire with no producer of `true` or `null`. Done (#14660): the field
  is gone; a shutdown cascades, and a user stop reads the one "keep agents
  running" setting (`runRegistry.ts`'s private `detachActiveChildren` is that
  reading's implementation, not an option).
- **Six end writers** share one block, built three ways:
  `{ kind: classifyAgentError(e), message: getSdkErrorMessage(e) }` at
  `runLaunchGuard.ts:80-85` and `childRunLoop.ts:724-730`, and `failedEnd`
  (`AgentRunLifecycle.ts:207-231`) through `normalizeProviderError`.
- **`halted` means two things** (done 2026-11-04: the loop phase `turn.end`
  maps to is now `turn.ended`; `halted` is only the `run.position` row).
- **The stopped vocabulary**: `RUN_OUTCOME.CANCELLED`, `RunGroup 'interrupted'`,
  `RunNotice` (six values), `ScriptCallStatus` (`interrupted`, `cancelled`,
  `skipped`), `ScriptDeliverySummary.outcome 'stopped'` (one producer,
  `scriptRun.ts:302`), compaction `'cancelled' | 'interrupted'`,
  `request.decided` action `cancel` with a free-text `cause` nothing reads,
  `FollowUps.release('recoverable' | 'terminal')` read as a boolean.
  `AgentTool.ts:264` stamps `reason: 'user'` on every cancelled child.
- **Resume refusals**: `earlierBuild` detected three times in one resume
  (`resumeRun.ts:186,278`, `resumability.ts:51`), `ownedElsewhere` three
  times (`resumeRun.ts:211,275`, `resumability.ts:87`); `unusableCheckpoint`
  and `notResumable` are only worded; `pluginUnavailable` is lumped with two
  others by its one consumer.
- `COMPACTION_REASONS[reason].trigger` is written to `context.edit`
  (`compaction.ts:228`) and, since #14639, read by the run-state fold: an
  `overflow` edit closes the failed invocation (`runState.ts:416-417`).

**Proposal.** `stopOrFailure(cause)` beside `outcomeFromCause` is the one
decider; `endRun`, `endChildLoop`, `runLaunchGuard` and the CLI call it;
`abort` left `AgentErrorKind` in #14641. `StopCause` is `'user' | 'shutdown'` and
`released` callers say which. Every stop goes through `RunRegistry.interrupt`
so a stop record always exists; `stopEnd` has one caller; `accepted` folds
into the result. `detachActiveChildren` leaves the wire; `shutdown` implies
cascade inside the registry. One `runEndError(cause)`. The script delivery
summary says `cancelled`. Ownership and build are decided once, in
`runRejection`, and the earlier checks go. `trigger` is read by the run-state
fold (landed, #14639).

_At `c78e9f9` (2026-11-17), the stop paths have moved: `childRunLoop.ts`
and `runLaunchGuard.ts` are gone, and with them `endChildLoop`, `writeEnd`,
`isTurnInterrupted` and `failedEnd`. `StopCause` is now
`RunStopReason`, `'user' | 'released'`, with no `shutdown`
(`packages/harness/src/shared/schemas/runRecords.ts:107`); `markStopped`,
`stopEnd`, `stopAll`, `awaitInBand` and `RunStop` have no reference, and
the registry's stop doors are `interrupt`, `stop`, `interruptAll` and
`dispose` (`packages/harness/src/agent/runtime/runRegistry.ts:650-832`).
The end block has one builder: `classifyAgentError` returns the run end's
whole `error`, called at `processRun.ts:168` and
`AgentRunLifecycle.ts:172`. Still open: `stopOrFailure` is not built; the
script delivery summary still says `stopped`
(`packages/harness/src/shared/schemas/scriptDelivery.ts:29`);
`FollowUps.release` still takes `'recoverable' | 'terminal'`
(`packages/harness/src/agent/runtime/FollowUps.ts:86`); an earlier build is
still detected twice in one resume, both through `runReadRefusal`
(`resumeRun.ts:88-92`, `resumability.ts:37-41`; `ownedElsewhere` is gone).
The other deciders and the remaining stopped vocabulary were not re-read._

_At 2026-11-20, every production `Cause.hasInterrupts` site was re-read.
The ones that asked "did the run stop" call the owner: `readCause`
(`packages/harness/src/agent/runtime/causeReading.ts`) and the session
description's finalizer (`sessionDescription.ts`) ask `outcomeFromCause`;
`endVerdict` (`AgentRunLifecycle.ts`) no longer wraps it in a ternary that
returned its own answer; and `commitEnd` reads the outcome its caller's
verdict decided instead of asking the exit again (`Cause.hasInterrupts`:
38 files to 36). `stopOrFailure` is not built: `endVerdict` is that
richer answer (the outcome, and the failure that rode a stop), and the
two run terminals left (`endRun`, `processRun.ts`'s `endProcessChild`) both
call it. The sites kept ask other questions: whether a catch or a
finalizer passes an interruption through (`definition.ts`,
`LatexToolingController.ts`, `LspTools.ts`, `arxivProcessor.ts`), whether
an interrupted call proves anything about a route (`ModelRetryGate.ts`),
whether a fiber's exit is interrupts only, so that nothing is logged or
the process exits 130 (the hosts' report handlers, `executeCli.ts`,
`cliCommand.ts`, `runRegistry.ts`'s `drained` and `notOpened`, `commitEnd`'s
re-raise). The three bare `Effect.interrupt` re-raises (two in
`ModelInvoker.ts`, one in `compaction.ts`) still drop a failure that rode
beside the stop, where the tool dispatch keeps it as a defect
(`toolUseDispatch.ts:488-498`). Keeping it there too would make a root
run that the person stopped end in an `AgentError` whenever a stream's
finalizer fails as the stop unwinds it; how often a provider stream's
close fails on interruption was not measured, so this waits for that
evidence before every stop can surface an error. `openResume` reads the run's facts once and decides
from that read: a failed read is `refusalFor`'s, and the continuation is
`continuationOf` (`packages/harness/src/agent/storage/continuation.ts`) over
it, so an earlier build is detected once (2026-11-20). `FollowUps.release`'s two literals stay until `runLoop.ts`, their
one caller, is free to change. The script delivery's `stopped` stays (the
2026-11-17 triage note)._

_2026-11-21: `FollowUps.release` takes the boolean `finishRun` decides
(`release(terminal: boolean)`); its two literals are gone._

**Give up.** Nothing observable; the hosts converge on the registry's
behaviour, which is the documented one.

## 6. The model-call failure path

- **Dead outcomes.** Done: `FailedNext` `cancel` and the `tool.result`
  disposition `cancelled` are deleted with their dead readers (a person's
  cancel travels `ask` → `request.decided`).
- **A truncated turn was a silent success (landed).** #14638 stamps
  `response.finalized` with `cut` (`length` or `content-filter`,
  `packages/harness/src/agent/runtime/loop/rows.ts:38-54`) and the hosts end
  such an answer with a note; #14639 makes Anthropic's
  `model_context_window_exceeded` the `context-overflow` failure
  (`packages/llm/src/api/anthropicMessages.ts:456`), which the loop answers by
  compacting once and resending.
- **An abnormal stream end lands on three kinds.** Google non-completed status
  → `malformed-output` (`googleInteractions.ts:482-484`) but the same status
  in a background snapshot → `provider-rejection` (`:672-682`); OpenAI
  `failed`/`cancelled` → `provider-rejection` (`openaiResponsesCodec.ts:129-145`);
  the background ack splits by status (`openaiResponses.ts:233-235`). "No
  completed turn" is checked three times (`assembleTurn.ts:263-264`,
  `turn.ts:617-623`, `ModelInvoker.ts:336-345`). A `SyntaxError` is
  pre-checked twice before `sdkModelError` already maps it
  (`openaiResponsesCodec.ts:455-461`, `openaiResponses.ts:180-187`). The
  Google wrapper passed only `status` to `sdkModelError`, so Google 429s
  never carried `retryAfterMs` (done 2026-11-05: it passes the reply's
  headers too).
- **Retry has several owners.** The invocation loop decides the budget and
  the next step (the documented one owner), but the wait is split: a fixed
  `RETRY_BACKOFF_MS = 1000` sleep in `pauseBefore` (`invocation.ts:245`)
  that ignores `retryAfterMs`, plus `ModelRetryGate`'s jittered backoff that
  engages only when `scope` is set, so a scoped failure waits both, and a
  failure with no route (no `scope`) waits the flat sleep alone. `maxRetries: 0`
  is set at six SDK sites, and only Anthropic sets a request timeout.
- **A tool fails three ways** (`throw new ToolError` ×160, `errorResult()`
  ×40, literal `status: 'error'` ×26) and a thrown error is converted twice
  with two message texts (`packages/harness/src/tools/core/definition.ts:106-128`,
  `packages/harness/src/tools/core/toolCallParsing.ts`). The
  tool boundary is catch-budget plane 3, so catching is right; but
  `definition.ts:106` squashes a defect, a programming error, into a
  model-visible error with no log. `diagnostics.code` values (`hook_denied`,
  `tool_unavailable`) and `diagnostics.name` have no reader; "skipped" is
  signalled both as a disposition and as `name: 'Skipped'`, and
  `scriptRun.ts:53` checks both.

**Proposal.** The loop reads `finishReason` (landed: #14638, #14639). One `terminalStatusFailure(status)` in `assembleTurn` and one
"no completed turn" check; the Google wrapper passes headers like the other
two (done). The gate owns every wait, the no-route failure's included: `pauseBefore`'s
sleep goes and `retryAfterMs` is honoured. One thrown-to-result converter; a non-`ToolError` defect is
logged at `warn` before it becomes a result; one skip signal; `diagnostics`
values get a reader or go.

_Done 2026-11-06: the loop waits once before a resend, as long as the
provider asked (`retryAfterMs`) else the base backoff, and nothing for a
failure the route gate cooled; `ToolResult.diagnostics` is gone with its
schema, its sanitizer and twelve producers (nothing read it: not the
model's text, not a surface, not a row reader), and a schema failure
reaches the model as its rendered issue tree in the one error text._

_At `c78e9f9` (2026-11-17): a defect that is not a `ToolError` is logged
before it becomes the model's error result
(`packages/harness/src/tools/core/definition.ts:137-145`); the base
backoff lives in the gate (`ModelRetryGate.ts:16`). Still open: the skip
signal is still both a disposition and `name: 'Skipped'`
(`packages/harness/src/agent/runtime/scriptRun.ts:48`), and
`terminalStatusFailure` is not built. The abnormal stream ends have
converged: Google's non-completed statuses, live and background, and
OpenAI's `failed`/`cancelled` are all `provider-rejection`
(`packages/llm/src/api/googleInteractions.ts:496,658,738`,
`openaiResponsesCodec.ts:120-145`), and neither OpenAI file pre-checks a
`SyntaxError`. One "no completed turn" check was rejected: the three
guard three boundaries of the `Model` interface
(`.agents/docs/refuted-candidates.json`)._

_At 2026-11-20: the one skip signal is refused (`RUN-one-skip-signal` in
`.agents/docs/refuted-candidates.json`: a disposition `skipped` is a call
whose body never ran, `name: 'Skipped'` a delegation whose body ran and
whose child was stopped). `terminalStatusFailure` is not built: the kind
has converged, and what remains differs per provider, OpenAI's failure
codes deciding whether a repeat can clear it
(`openaiResponsesCodec.ts`'s `terminalParts`) and Google's two sites
(`googleInteractions.ts`, live and background) naming the turn in their
own words; one helper over two sites of one provider is not worth its
name._

**Give up.** A silent success on truncation, which is the defect.

## Rejected

- **The `Symbol.for` error marks, SDK-internal retries, the launch
  presenter**: ruled in the error-pipeline note's rejected findings; not
  re-proposed.
- **The vendor phrase and code tables in `verdict.ts`**: per-provider by
  nature (a vendor's wording), and already the single owner; no `if (provider
  === X)` exists elsewhere in the failure path.
- **The 408/409 split between `isRetryableStatus` and `isTransientHttpStatus`**:
  documented as deliberate (a tool fetch and a model call differ on 409);
  the inline third copy is the find, not the split.
- **`OpenOptions.persistent` and the in-memory database**: the SDK's documented
  embedding mode.

## Order

§1 first, as independent PRs per row (the upcast deletion landed; the
`ValuesStore` split is the one left with design weight, beside the
`databaseLayer` mode and the busy policy). §2 is one PR. §3 and §4
are one PR per package side (llm's kinds, then the harness's unions and
classifiers, then the app's wrappers). §5 is two PRs: the one decider and the
one stop door. §6 is one PR for the dead literals, one for the stream end and
the gate, and the `finishReason` one, which landed (#14638, #14639).
