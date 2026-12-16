# The code-debt sweep: open items

Date: 2026-12-09
Status: proposed
Origin: the core-and-architecture sweep's code-debt run, which read every
package outside the UI through three lenses (silent failures, the Effect
rules no linter enforces, names and comments) on 2026-12-02 and again on
2026-12-09. This note replaces the two notes of those runs, whose text is
in git history. What is open is sign-in and credential code the sweep
leaves to the owner, and renames that change a public name.

## Open

### Sign-in and credential code, recorded and not edited

1. **A failed device-code copy is logged off its module's channel.**
   `deviceCodeDetail`
   (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
   logs the warning without the module's log channel. Fix: pipe the log
   through `withLogChannel` before `Effect.as(false)`.
2. **`signOutCliSubscription` widens a tagged failure to `Error`.**
   `packages/cli/src/runtime/models/subscriptionLogin.ts` maps the
   provider's status and sign-out failures with
   `Effect.mapError(ensureError)`, which no caller needs: `ensureError`
   returns an `Error` subclass unchanged. Drop the `mapError` and let the
   tagged error reach the command's boundary.
3. **An `Error` built only to carry a message.**
   `packages/harness/src/agent/runtime/modelAccess/planQuotas.ts` passes
   `new Error('The answer named no usage window.')` into its failure
   helper. Fix with the quota failure's own message field, if the helper
   grows one.
4. **An unreadable secrets store reads as an `unknown` key origin with no
   log.** The environment probe
   (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`) tells the
   setup model where each key comes from, and catches `SecretsFailed` to
   `'unknown'` silently. Proposed: log the cause at warn.
5. **A fatal refresh drops the cause of an unreadable stored session.**
   The subscription coordinator's refresh
   (`packages/llm/src/oauth/SubscriptionOAuthCoordinator.ts`) reads the
   stored record with `Effect.orElseSucceed` before it signs the account
   out. Nothing is lost silently (a record that does not decode is no
   session to adopt, and a store that cannot be reached fails the write
   that follows), but the read's own cause is never logged. Proposed: log
   it at warn.
6. **The credential switch is still called a "move"** in
   `packages/harness/src/agent/runtime/modelAccess/routeDecision.ts` and
   beside `PLAN_ROUTES` in `packages/llm/src/errors.ts`. The root guide
   asks for the outcome's own name; the wording is the owner's.

### Needs a decision

7. **`UsageLog` could be a `Context.Reference`.** `UsageLog`
   (`packages/harness/src/shared/usageLog.ts`) has a sensible default,
   `UsageLog.disabled`, which the process layer provides by hand when the
   host passes none
   (`packages/harness/src/controllers/session/sessionLayer.ts`) and the
   test kernel provides by name (`src/test-kernel/support/testKernel.ts`,
   `src/test-kernel/support/scriptedRunLayers.ts`). As a reference the
   static and the default argument go, and `UsageLog` leaves the
   requirement unions that name it (the process runtime, the session
   description, the model invoker, the helper model, the off-row model
   call). The cost: a reference's identifier is `never`, so the host's
   usage layer (`packages/texra/src/telemetry/UsageLogService.ts`) and the
   process layer's `usageLog` option become `Layer.Layer<never, …>`, and
   the option would take any layer without complaint. That loosens a
   public type (`@texra-ai/worldline/host` exports `UsageLog`). Choose:
   convert and keep the option typed by a branded layer alias, or keep the
   service and accept the hand-provided default as the one place an
   embedder's "no reporting" is said.
8. **The "refusal" family behind public names.** `RefusalDecision`
   (`packages/harness/src/shared/schemas/request.ts`),
   `ResumeRefusalSchema` and `runActionRefusal` name TeXRA's own rejection
   on the public surface. Their internal companions were left with them so
   one concept keeps one word: `ResumeRefusal`, `describeRefusal`,
   `checkpointRefusal`, `refusalFor`
   (`packages/harness/src/agent/runtime/resumeRun.ts`,
   `packages/harness/src/agent/storage/continuation.ts`,
   `packages/harness/src/shared/schemas/followUp.ts`) and `refusalCopy` /
   `refusalResult` (`packages/harness/src/tools/approval/refusalCopy.ts`).
   One SDK 0.x commit could rename the three public names
   (`DeclineDecision`, `ResumeRejectionSchema`, `runActionRejection`) and
   the companions with them. The 2026-12-09 run held it for #15425, which
   edited `packages/harness/src/schemas.ts`.
9. **`'orphan-settlement'`**, the `reason` literal of
   `RunHistoryInconsistent`
   (`packages/harness/src/shared/session/runState.ts`), is printed in the
   public API reference (`packages/harness/docs/api/plugins.md`) and in
   `packages/harness/docs/spec.md`. Nothing branches on it; renaming it to
   `orphan-result` is an SDK-visible change.
10. **"refusal" in comments.** Fewer than a hundred lines outside the
    tests still say "refusal", some for TeXRA's own rejection or a
    person's denial (the llm package's model refusals are correct). They
    need a per-site read: `rejection` for TeXRA's own, `denial` for a
    person's.

## Checked and left

- **A forked fiber's failure.** Effect 4 reports nothing when a fiber
  started with `forkScoped`, `forkIn` or `forkChild` fails. Every fork
  site was listed with its fiber's error type, and each is one of three
  kinds: its fiber cannot fail, it is joined or awaited, or it goes
  through the reporting forms (`runFork`, the repo's scoped fork). A new
  fork whose fiber can fail needs one of the three.
- **`return yield* Effect.fail(x)`** remains where the value cannot be
  yielded: `packages/texra/src/controllers/server/serviceSession.ts`,
  `packages/texra/src/controllers/session/workspaceFileOptions.ts` and
  `packages/cli/src/chat/tui/sessionExitController.ts` fail with a plain
  value, and in `packages/texra/src/tools/lean/direct/leanServerPool.ts`
  yielding the error breaks the pool's type inference.
- **Services read with `serviceOption`** where absence is the meaning
  (`ModelFetch`, `CliBinaries`, `InlineComments`,
  `LeanLanguageServices`, `AppNamespace`).
- **About 100 signatures declare `Error`**: host or port contracts, which
  the guide allows, or CLI command boundaries whose callers branch on
  nothing.
- **`rejoin`'s `catch: (cause) => cause`**
  (`packages/llm/src/api/transport.ts`) is deliberate and documented: the
  raw rejection is compared by identity with the primary failure's cause
  and otherwise raised as a defect, so it must not be wrapped.
- **`new Error(...)` as the `cause` of `DatabaseOpenFailed` and
  `SandboxUnavailable`**
  (`packages/harness/src/controllers/session/databaseLayer.ts`,
  `packages/harness/src/agent/codeSandbox/codeSandbox.ts`): the message is
  derived from that cause by design.
- **`desktopWindows.ts`'s `console.error`**
  (`packages/desktop/src/main/desktopWindows.ts`): the service-client e2e
  reads that line on stderr.
- **Predicates whose failure is the answer**, not a masked failure:
  `isRegExp` (`packages/harness/src/common/plugins/hookConfig.ts`),
  `filePathOfFileUrl`, the `JSON.stringify` fallbacks for a cyclic value
  in the transcript text, the doctor's readability probe and
  `storeOpenElsewhere`.
- **Documented best-effort writes and reads**: the terminal control
  writes, the desktop log file's append and rotation (the log sink cannot
  log its own failure), the pty helper's mode fix, the crash handler's
  manifest read, the git read that answers null when git cannot run, and
  the unreadable JSON store's version probe.
- **The CLI update check's Homebrew parse**
  (`parseHomebrewFormulaVersion`,
  `packages/cli/src/runtime/platform/updateChecker.ts`): external output,
  silent by design so the check never gets between the person and their
  session.
- **`catchDecoding` on provider replies** (the ChatGPT claims'
  organization entries in
  `packages/llm/src/oauth/chatgpt/chatgptProvider.ts`, and
  `packages/llm/src/oauth/jwtDecode.ts`): display claims and hints read at
  the provider boundary, never persisted, never an authorization decision.
  The xAI device-code error body falls back to an empty error the same
  way, and the status-based failure below it is still raised.
- **`default` cases that are partial classifiers**, not dropped events:
  `pendingKeyOf` and `standingAfter` answer null for a row that is
  neither, and the compaction projection ignores other log types.
- **Windows clipboard.** `readWrittenPng` reads any PowerShell failure as
  no image. That is stated in the code; telling the cases apart means
  parsing stderr.
- **The `*Refused` tagged errors** (`LaunchRefused`, `ResumeRefused`,
  `RunHistoryRefused`, `ToolsRefused`, `PluginsRefused`,
  `HistoryQueryRefused`) and **`RunAdmissionClosed`** are `_tag`s, which
  keep their spelling; renaming one is a format change for any host that
  matches on the tag.
- **`desktop:settlePrompt`**
  (`packages/desktop/src/shared/desktopPromptMessages.ts`) is an IPC
  channel id; channel spellings stay.
- **"fold" as a verb** ("the view folds a row") is ordinary programming
  English; the guide's table bans the noun and "folded". `RowRead.fold`
  (`packages/harness/src/shared/session/runRowReads.ts`) is a reducer
  field and keeps its name. The UI's word for a collapsed group on
  screen, the CSS word for a visual border, and "grammar" for the syntax
  of skill, program and fact names are the ordinary senses too.
- **Three index forms stay**: `children[children.length - 1]` in
  `packages/cli/src/chat/tui/render/ansiMarkdown.ts`, where `.at(-1)`
  widens the type, and two indexed assignments that `.at()` cannot
  express.
