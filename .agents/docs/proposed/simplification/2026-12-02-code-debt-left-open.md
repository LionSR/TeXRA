# Code debt: what the 2026-12-02 sweep left open

Date: 2026-12-02
Status: proposed

## Silent failures

The sweep read every empty or comment-only `catch`, every `catch` that drops
its cause, every `Effect.ignore`, `Effect.orElseSucceed`, `Effect.catch*`,
`Effect.option`, `Effect.result` and `Effect.exit` whose failure is not
logged, every `catchDecoding`, every `??` over a read, and every `switch`
whose `default` returns nothing, in `packages/harness/src`,
`packages/llm/src`, `packages/texra/src` (outside `ui/`), `packages/cli/src`
(outside `chat/tui`), `packages/extension/src` and
`packages/desktop/src/main`, against `main` at `3b87fdd`. About 460
Effect error-handling sites and every raw `catch`; nearly all already log
through `logFailure`, carry the failure on as data, or sit behind
`meansAbsent` / `listedEntryGone`.

What landed: a stored blob that does not inflate is named as unreadable,
with its cause, instead of missing (`blobText`,
`packages/harness/src/controllers/session/rowCodec.ts`; the 2026-12-01
storage note's item 3); the Codex reasoning-level probe logs the exit and
stderr of an unsuccessful run before caching the unprobed levels
(`packages/texra/src/tools/agentCli/codexConfig.ts`).

### Recorded, not changed: sign-in and credential code

- **A fatal refresh deletes a stored session it could not read.**
  `SubscriptionOAuthCoordinator.refresh`
  (`packages/llm/src/oauth/SubscriptionOAuthCoordinator.ts:372`) reads the
  stored session with `Effect.orElseSucceed(() => null)` before deleting
  it. A session that does not decode is gone either way (the refresh was
  fatal), and a store that cannot be reached fails the delete that
  follows, so nothing is lost silently; but the read's own cause is never
  logged. Proposed: log it at warn before the delete. Left because the
  area is sign-in code.
- **The xAI device-code error body.** `parseOAuthJson(..., DeviceErrorBodySchema)`
  falls back to an empty error with `Effect.orElseSucceed`
  (`packages/llm/src/oauth/xai/xaiProvider.ts:249`): a body that is not an
  error object carries no code, and the status-based failure below it is
  still raised. A provider reply, not stored data.
- **`catchDecoding` on provider replies**: the xAI token response's
  `expires_in` (`xaiProvider.ts:117`, refuted as
  `LLM-xai-token-expiry-one-reading`), the ChatGPT claims' `organizations`
  entries (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts:141`) and
  `absentWhenInvalid` (`packages/llm/src/oauth/jwtDecode.ts:17`): display
  claims and hints read at the provider boundary, never persisted, never
  an authorization decision.
- **`SecretsFailed` read as an `unknown` key origin**
  (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts:244`): the probe
  tells the setup model where a key comes from, and an unreadable store is
  shown as `unknown` with no log. Proposed: log the cause at warn. Left
  because the area is credential code.

### Checked and left

Accepted exceptions under §15 of
`.claude/skills/code-review/references/review-checklist.md`:

- **Predicates whose failure is the answer** (not a masked failure):
  `isRegExp` (`packages/harness/src/common/plugins/hookConfig.ts:146`),
  `filePathOfFileUrl` (`packages/harness/src/utils/core/pathBasics.ts:33`),
  `serializes` (`packages/llm/src/api/failureReply.ts:116`), the
  `JSON.stringify` fallbacks for a cyclic value
  (`packages/harness/src/shared/transcript/conversationFormat.ts:37`,
  `transcriptText.ts:113`), the doctor's readability probe
  (`packages/cli/src/runtime/doctor.ts:220`) and the store-held probe
  (`storeOpenElsewhere`, `packages/harness/src/controllers/session/databaseLayer.ts:661`).
- **L3 documented best-effort writes and reads**: the terminal control
  writes (`packages/cli/src/tui/terminalCleanup.ts:42`), the desktop log
  file's append and rotation (`packages/desktop/src/main/desktopAppLog.ts:184`,
  `:203`; the log sink cannot log its own failure), the pty helper's mode
  fix (`packages/desktop/src/main/desktopPtyHost.ts:154`; the spawn reports
  its own error), the crash handler's manifest read
  (`packages/cli/src/runtime/platform/cliContext.ts:293`), the deleted
  launch directory (`packages/cli/src/runtime/headless/interruptedResumeHint.ts:11`),
  the file-write lane's key (`packages/harness/src/utils/files/fileWriteLane.ts:28`;
  the write itself reports the I/O), the git read that answers null when
  git cannot run (`packages/harness/src/utils/system/git.ts:53`), and the
  unreadable JSON store's version probe
  (`packages/harness/src/platform/defaults/jsonStore.ts:213`; the open
  that failed reported why, and each read tries again).
- **The CLI update check's Homebrew parse**
  (`parseHomebrewFormulaVersion`, `packages/cli/src/runtime/platform/updateChecker.ts:184`)
  and its per-entry `catchDecoding` (`:170`): external output, documented
  silent so the check never gets between the person and their session; a
  log line there would reach the CLI's console sink, which the check's
  commands run `quiet` to keep clean.
- **The anonymous install ID** replaced when the stored value is not a
  UUIDv4 (`packages/texra/src/telemetry/installId.ts:31`): documented, and
  the value carries nothing to lose.
- **Launch rejections the launcher already showed**: the LaTeX fix command
  (`Effect.option`, `packages/extension/src/commands/latex/latexCommands.ts:63`)
  and the setup launch (`packages/texra/src/controllers/onboarding/setupLaunch.ts:87`).
- **Cleanup on the way out** logged at debug: the Lean server's shutdown
  request and kill (`packages/texra/src/tools/lean/direct/leanServer.ts:402`,
  `:412`), sox's stderr ending (`packages/texra/src/controllers/session/audio.ts:203`)
  and a desktop prompt ended by its window (`packages/desktop/src/main/desktopPromptController.ts:60`).
  JSON-RPC's write and read failures log at debug only while the
  connection was not already closed, and close it with the cause as its
  reason (`packages/harness/src/tools/jsonRpc.ts:321`, `:352`).
- **`default` cases that are partial classifiers**, not dropped events:
  `pendingKeyOf` and `standingAfter` answer null for a row that is neither
  (`packages/harness/src/shared/schemas/sessionEvent.ts:486`,
  `packages/harness/src/shared/session/runRowReads.ts:342`), the compaction
  projection ignores other log types
  (`packages/harness/src/shared/runs/compactionActivityProjection.ts:117`),
  `threadRejection` answers null for an error code it does not recover
  (`packages/llm/src/api/anthropicThreads.ts:86`), and the Codex live tool
  log covers the item types that are tools
  (`packages/texra/src/tools/agentCli/codex.ts:169`, whose item table is
  total over the SDK's union).
- **The earlier-build scan's fact header** (the `json_valid`/`json_type`
  `CASE` guard in `earlierFactRuns`,
  `packages/harness/src/controllers/session/rowCodec.ts`): a payload
  whose header does not decode is not an earlier build's fact, and the
  read that meets its row reports it as damaged with its cause.

## Effect rules

The sweep read production code (`packages/*/src`, the UI frontends excepted)
for the Effect rules in root `AGENTS.md` that no linter enforces: the thunk
form of `Effect.try` / `Effect.tryPromise`, a `catch` that passes its cause
through or returns an untagged `Error`, a plain `new Error(...)` failure,
`yield* Effect.fail(x)` over a yieldable `x`, a whole `Effect.context` re-provided,
a hand-provided default where a `Context.Reference` belongs, and a log line
off its module's channel or with its payload as a message part.

The thunk form, a pass-through `catch` (one deliberate exception, below) and
`yield* Effect.fail` over a yieldable error have no instance left: every
`Effect.try` / `Effect.tryPromise` takes `{ try, catch }`, every `catch` builds
a tagged error, and the three `yield* Effect.fail(x)` sites yield a generic
`E` the compiler cannot treat as yieldable. The sweep fixed seven log sites
off their module's channel, eleven payloads passed as message parts (a
non-`Cause` value there is `JSON.stringify`'d into the line, so an `Error`
read as `{}`), and two `Error`s built only to carry a message. What it left:

### `UsageLog` as a `Context.Reference`

`UsageLog` (`packages/harness/src/shared/usageLog.ts:50`) has a sensible
default, `UsageLog.disabled` (`:63`), which `processLayer` provides by hand
when the host passes none (`packages/harness/src/controllers/session/sessionLayer.ts:339`)
and the test kernel provides by name (`src/test-kernel/support/testKernel.ts:267`,
`src/test-kernel/support/scriptedRunLayers.ts:238`). As a `Context.Reference`
the static and the default argument go, and `UsageLog` leaves six requirement
unions (`packages/harness/src/platform/processRuntime.ts:103`,
`packages/harness/src/agent/runtime/sessionDescription.ts:124`,
`packages/harness/src/agent/runtime/ModelInvoker.ts:192`,
`packages/harness/src/agent/runtime/helperModel.ts:70`,
`packages/harness/src/agent/runtime/run/modelCall.ts:57`, the test kernel's
list).

Why it needs a decision: a reference's identifier is `never`, so the host's
usage layer (`packages/texra/src/telemetry/UsageLogService.ts:373`) and the
`usageLog` option of `processLayer` become `Layer.Layer<never, …>`, and the
option would take any layer without complaint. That loosens a public type
(`@texra-ai/worldline/host` exports `UsageLog`). Proposed: convert, and keep
the option typed by a branded layer alias, or keep the service and accept the
hand-provided default as the one place an embedder's "no reporting" is said.

### Sign-in and subscription code (recorded, not edited)

- `packages/texra/src/controllers/modelAccess/subscriptionProviders.ts:108`:
  `deviceCodeDetail` logs a failed copy without its module's `CHANNEL`
  (`subscriptionProviders`). Fix: `.pipe(withLogChannel(CHANNEL), Effect.as(false))`.
- `packages/cli/src/runtime/models/subscriptionLogin.ts:122`:
  `signOutCliSubscription` widens the provider's tagged sign-out failure to
  `Error` with `Effect.mapError(ensureError)`, which no caller needs:
  `ensureError` returns an `Error` subclass unchanged. Fix: drop the
  `mapError` and let the tagged error reach the command's boundary.
- `packages/harness/src/agent/runtime/modelAccess/planQuotas.ts:248`: a
  `new Error('The answer named no usage window.')` built only to carry a
  message into `failed(...)`. Fix with the quota failure's own message field,
  if `failed` grows one.

### Checked and left

- `packages/llm/src/api/transport.ts:215`: `rejoin`'s
  `catch: (cause) => cause` is deliberate and documented: the raw rejection
  is compared by identity with the primary failure's cause and otherwise
  raised as a defect, so it must not be wrapped.
- `packages/harness/src/controllers/session/sessionOwners.ts:225` and `:249`:
  the session captures `Effect.context<RunServices>()` whole and provides it
  to the run forks. A `Context.pick` there would drop the references the
  process provided above it (minimum log level, tracer, loggers), which every
  run must keep. Every other capture in the harness already picks.
- `packages/cli/src/runtime/headless/executeCli.ts:390` and
  `packages/texra/src/controllers/session/hostSnapshotSource.ts:293`: a cause
  or defect squashed to `ensureError(...)` to fit a port declared
  `Effect<…, Error>`. Changing either changes which failures are caught where,
  and the port types are the hosts' contract.
- `packages/harness/src/common/parsing/safeParseJson.ts:15`
  (`Result<unknown, Error>`; `safeParseYaml` beside it was deleted on
  2026-12-03 for Effect's `Yaml.parse`), and the sync
  `Result.try({ catch: ensureError })` in
  `packages/harness/src/agent/followUp/Inbox.ts:272` and
  `packages/cli/src/commands/_helpers/cliCommand.ts:336`: sync `Result`
  values read for their message at the call, not an Effect failure channel.
- `packages/harness/src/controllers/session/databaseLayer.ts:242` and
  `packages/harness/src/agent/codeSandbox/codeSandbox.ts:250`: `new Error(...)`
  as the `cause` of `DatabaseOpenFailed` and `SandboxUnavailable`, whose
  message is derived from that cause by design.
- `packages/harness/src/utils/system/execUtils.ts:398` (`executeCommand`),
  `packages/extension/src/frontend/ui/errorHandlingUtils.ts`,
  `packages/extension/src/frontend/latex/openBuild.ts:103`,
  `packages/extension/src/frontend/editor/activeFileGuards.ts:126` and
  `packages/texra/src/utils/files/pastedImageUtils.ts:55`: log on the
  caller's channel, as each one's documentation says.
- `packages/harness/src/tools/pluginCatalog.ts:132`: the switch-read failure
  logs with no channel; the module names none of its own (`mcp` is the
  revision key's). Choosing one is a naming decision, not a fix.
- `packages/harness/src/platform/defaults/fileSecrets.ts:74`, `:207`, `:214`:
  credential code, read only; its callers run under `withLogChannel('secrets')`.

## Names and comments

The sweep renamed the internal identifiers that still used the root guide's
avoided words (`UnfoldedDraft`, the launch, storage and request "refusal"
names, the sandbox realm's `settle`, three `settled` locals), replaced the
noun "fold", "arm", "park", "phase move", "plane" and "admission" in
comments with the reader each one means, dropped issue numbers that stood
beside a stated reason, and fixed two comments that named a member the code
does not have (`settled` for `LocalSession.drained`, `parentRun` for
`parentId`). What it did not do, and why:

### Needs a public-API decision

- **The "refusal" family behind public names.** `RefusalDecision`
  (`packages/harness/src/shared/schemas/request.ts`, in
  `config/api-reports/harness.plugins.api.md`), `ResumeRefusalSchema` and
  `runActionRefusal` (`harness.schemas.api.md`) name TeXRA's own rejection.
  Their internal companions were left with them so one concept keeps one
  word: `ResumeRefusal`, `describeRefusal`, `checkpointRefusal`,
  `refusalFor`, `ResumeRefusalAnswer` (`packages/harness/src/agent/runtime/resumeRun.ts`,
  `packages/harness/src/agent/storage/continuation.ts`, `packages/harness/src/shared/schemas/followUp.ts`) and
  `refusalCopy` / `refusalResult` (`packages/harness/src/tools/approval/refusalCopy.ts`). One SDK
  0.x commit could rename the three public names (`DeclineDecision`,
  `ResumeRejectionSchema`, `runActionRejection`) and the companions with
  them.
- **The `*Refused` tagged errors** (`LaunchRefused`, `ResumeRefused`,
  `RunHistoryRefused`, `ToolsRefused`, `PluginsRefused`,
  `HistoryQueryRefused`) and **`RunAdmissionClosed`** are `_tag`s, which the
  rule keeps; renaming them is a format change for any host that matches on
  the tag. The verb "refused" is not on the table, so the tags read
  correctly; only `RunAdmissionClosed` carries an avoided word.
- **`'orphan-settlement'`**, the `reason` literal of
  `RunHistoryInconsistent` (`packages/harness/src/shared/session/runState.ts`), is printed in the
  public API reference (`packages/harness/docs/api/plugins.md`) and in
  `packages/harness/docs/spec.md`. Nothing branches on it; renaming it to
  `orphan-result` is an SDK-visible change.
- **`desktop:settlePrompt`** (`packages/desktop/src/shared/desktopPromptMessages.ts`)
  is an IPC channel id; both ends ship together, but the rule keeps channel
  spellings.

### Left for an owner pass

- **"refusal" in comments.** About 400 comment lines across the packages
  still say "refusal" for TeXRA's own rejection or a person's denial (the
  llm package's model refusals are correct). Only the comments in files whose
  identifiers this sweep renamed were changed; the rest need a per-site read
  (`rejection` for TeXRA's own, `denial` for a person's), as the 2026-11-15
  names report (LC-3) already said.
- **"fold" as a verb** ("the view folds a row", "folds them into") is left:
  the table bans the noun and "folded", and the verb is ordinary programming
  English. `RowRead.fold` (`packages/harness/src/shared/session/runRowReads.ts`) is a reducer
  field and keeps its name.

### Checked and left

- `paper` identifiers: none left for the user's working unit; the remaining
  uses are scholarly documents, sample files and CLI example plugin names.
- "grammar" for the syntax of skill, program and fact names
  (`packages/harness/src/shared/schemas/skillName.ts`, `packages/harness/src/common/plugins/pluginPrograms.ts`,
  `packages/harness/src/shared/schemas/identifiers.ts`) and for syntax highlighters is the ordinary
  sense, not "handlers".
- UI "fold" (`StageList.renderFold`, `packages/texra/src/ui/progress/turnLayout.ts`, `packages/texra/src/ui/progress/components/UserMessage.ts`'s
  collapsed message) means a collapsed group on screen, and CSS "seam" in
  `packages/texra/src/ui/progress/components/RunTabsContainer.styles.ts` and `packages/texra/src/ui/styles/litStyles.ts` is a visual border.
- `PlanTool`'s `armed` goal and the terminal "re-arm" comments are the
  ordinary verb.
- Backticked identifiers, `{@link}` targets and file names in comments were
  checked against the source tree; apart from the two fixed above, every one
  that names nothing in the tree names an external API (Effect, the OpenAI
  and Codex SDKs, LaTeX Workshop, markdown-it, Electron) or a user-workspace
  file.
- `RFC 6749 §5.1` (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`) cites
  an external standard, not a planning document.

## Recorded leftovers

Scope: the free items of
`2026-12-01-evening-design-left-open.md`, `2026-12-01-layers-left-open.md`
and `2026-11-30-evening-design-left-open.md` in harness and app core code.
Landed with this note: the earlier-build plugin-fact scan is one SQL query
(`earlierFactRuns`, `packages/harness/src/controllers/session/rowCodec.ts`)
and `decodeRow` reads a fact's kind itself; the compaction reads the run's
binding now in force, so an overflow after a person's retry is measured on
the binding its summary goes out on; and a stored blob that cannot be read
says why instead of reading as missing.

Open:

1. **The opening's two fresh paths still end alike** (item 5 of "The run
   loop and the model call" in the 2026-12-01 evening note). One tail over
   the lead rows and the handed-down calls puts the fork's branch inside
   the opening's interruptible preparation
   (`packages/harness/src/agent/runtime/loop/runLoop.ts`, `openToolUse`):
   a stop pending while a fork opens would then cut its opening and refuse
   its launch, as it does a conversation's, where today it lands after the
   fork's rows commit. Keeping the fork outside that region makes the
   merged tail branch on the seed twice (its lead rows and its
   preparation), which removes no element. Needs the call on whether a
   fork's opening may be cut like a conversation's; then the tail is one.

Checked again and left, each for the reason its note gives, which still
holds on this branch:

- `consume` and `tryAttempt` both normalizing a failed stream's cause
  (`ModelInvoker.ts`): the retry gate's `recordExit` still squashes the
  attempt's raw cause between the two.
- The context-management event's constant `details`: deleting it removes
  a line from the card on every host.
- `withinTime` at the three awaited waits: moving it into the wait stops
  counting `self()`'s fork-seed read against the call's `timeoutMs`.
- A background child's receipt approval, the program tool's `describe`
  and `pluginAgent` reading every plugin's agents: each changes what the
  model reads.
- The aggregate `kind` column and `bareStart`
  (`packages/harness/src/controllers/session/`): a stored format change,
  and a pass over the view's run construction, respectively.
- `HostInteractions.dispose`: its other half is in the terminal UI's state
  (`packages/cli/src/chat/tui/state/subscribeApprovals.ts`).
- The llm items (`turnCost`'s plan flag, `ProviderRegion`, `SessionToken`,
  `DEFAULT_EFFORT`): public `@texra-ai/llm` surface.
