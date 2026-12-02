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
- **The earlier-build scan's fact header**
  (`Result.getOrUndefined(decodeFactHeader(...))`,
  `packages/harness/src/controllers/session/rowReader.ts:230`): a payload
  whose header does not decode is not an earlier build's fact, and the
  read that meets its row reports it as damaged with its cause.
