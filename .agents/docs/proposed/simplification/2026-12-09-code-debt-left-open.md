# Code debt: what the 2026-12-09 sweep checked and left

Date: 2026-12-09
Status: proposed
Origin: the Wednesday 2026-12-09 core-and-architecture sweep (code debt),
read on `main` at `3e89e2a`. It reran the three lenses of
`2026-12-02-code-debt-left-open.md` (silent failures, Effect rules, names
and comments) over every package outside the UI, sign-in and credential
code, and the files of the open #15425. Most of what that note listed was
already gone. The PR fixes what was left: two silent failures in the CLI,
two Effect-rule sites, and the remaining forbidden wording, citations, dead
exports and false comments. What was checked and kept is below, so a later
sweep does not chase it again.

## A forked fiber's failure

Effect 4 reports nothing when a fiber started with `forkScoped`, `forkIn`
or `forkChild` fails; only `runFork` and the repo's `scopedFork` carry
`withForkFailureReporting`. The sweep listed every fork site with the error
type of the fiber it starts (harness, app, extension, CLI, desktop main,
llm). Every one but the CLI's NDJSON progress tail is one of three kinds:

- its fiber cannot fail;
- it is joined or awaited;
- it goes through the reporting forms.

That tail is fixed in the PR. A new fork whose fiber can fail needs one of
the three.

## Silent failures checked and kept

- **Carried on as data or shown to the caller:**
  - the skill loader's issue lists;
  - `mcpConfig` warnings;
  - `routeDecision`'s answer;
  - `stateSettingWrite`'s `writeFailed`;
  - the `resources` tool's "not known";
  - `toolAvailability`'s `unknown`;
  - the CLI's `resumeRun` results;
  - plugin trust and program results;
  - `inputHistory`'s `readFailure`;
  - `linkCliService`, which writes its reason to stderr.
- **Defaults that classify rather than drop:** the stream-text default in
  `TraceEmitter.ts`, the Lean `onNotification` default, and the exhaustive
  `scriptRun` and `ownRunFile` defaults.
- **Absence, not failure:** `homeDirectory ?? '/nonexistent'`
  (`homeDirectory` warns), a fork's `load ?? state`, `queuedModelOf`, and
  `parseApprovalPolicy` over typed text.
- **Logged at debug or info on purpose:** the watch stream's deadline in
  `serve.ts`, the browser launch whose caller prints the URL, the update
  check, the Anthropic thread fallbacks after a warn, and the usage log
  that its drain already logged.
- **Windows clipboard.** `readWrittenPng` reads any PowerShell failure as
  no image. That is stated in the code; telling the cases apart means
  parsing stderr.

## Effect rules checked and kept

- **`return yield* Effect.fail(x)`.** Three sites fail with a plain value
  that cannot be yielded: `serviceSession.ts`, `workspaceFileOptions.ts` and
  `sessionExitController.ts`. In `leanServerPool.ts`, yielding the error
  breaks the pool's type inference.
- **Services read with `serviceOption`, where absence is the meaning:**
  `ModelFetch`, `ValidationModel`, `CliBinaries`, `InlineComments`,
  `LeanLanguageServices` and `AppNamespace`. `UsageLog` is still the open
  decision of the 2026-12-02 note.
- **About 100 signatures declare `Error`.** They are host or port contracts,
  which the guide allows, or CLI command boundaries whose callers branch on
  nothing.
- **`desktopWindows.ts`'s `console.error`.** The service-client e2e reads
  that line on stderr.

## Names checked and kept

- **The public "refusal" family** (`RefusalDecision`, `ResumeRefusalSchema`,
  `runActionRefusal` and their internal companions) waits for #15425, which
  edits `packages/harness/src/schemas.ts`. Rename it together after that
  merges.
- **Wording left for the owner.** The credential switch is still called a
  "move" in `routeDecision.ts`, `ProgressApiKeyRetryController.ts` and
  `PLAN_ROUTES`. That is sign-in and credential code, left for the owner.
- **Persisted, wire or test-protocol strings keep their spelling:**
  `child.park`, `'orphan-settlement'`, `RunAdmissionClosed`,
  `desktop:settlePrompt` and `GOLDEN-PARK`.
- **Three index forms stay.** `children[children.length - 1]` in
  `ansiMarkdown.ts`, where `.at(-1)` widens the type, and two indexed
  assignments that `.at()` cannot express.
