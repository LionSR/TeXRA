# Agent SDK readiness: the 2026-12-03 run (eleventh), one unexport landed

Date: 2026-12-03
Status: proposed (one behavior-preserving unexport landed with this note; the
structural theme is a verified negative for the eleventh run running, the
standing owner-gated win is unchanged, and the genuinely cross-module `TS4023`
names stay exported)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`
subdirs), the model handler (`ModelInvoker`, `modelAccess/ModelAccess`,
`run/modelCall`, `ModelRetryGate`, `helperModel`), the logger (`logger/`,
`agent/trace/`) and the public host surface (the `@texra-ai/worldline` entry
files and the `LocalSession`/`Sessions` in `effect/`) — looking for wrapper
layers, pass-through indirection, redundant interfaces, single-caller helpers
that only forward, re-export shims, dead declarations, dual representations of
one fact, and logical units that could run as independent agents. Read against
`main` at `7c2a341`, continuing the ten prior agent-SDK-readiness notes
([2026-11-20](2026-11-20-agent-sdk-readiness-audit.md),
[2026-11-21](2026-11-21-agent-sdk-readiness-shallow-indirection.md),
[2026-11-23](2026-11-23-agent-sdk-readiness-left-open.md),
[2026-11-24](2026-11-24-agent-sdk-readiness-left-open.md),
[2026-11-25](2026-11-25-agent-sdk-readiness-left-open.md),
[2026-11-27](2026-11-27-declarations-with-no-consumer.md),
[2026-11-28](2026-11-28-agent-sdk-readiness-left-open.md),
[2026-11-29](2026-11-29-agent-sdk-readiness-left-open.md),
[2026-11-30](2026-11-30-agent-sdk-readiness-left-open.md),
[2026-12-02](2026-12-02-agent-sdk-readiness-left-open.md)).

## Headline

The SDK surface stays well-aligned, for the eleventh run running. This run did
not only trust the ten prior notes: it re-read the model handler
(`run/modelCall.ts`, `helperModel.ts`) and the logger entry (`logger/effectLog.ts`)
line by line. They are deep modules — a small interface over dense behavior, no
forwarding. `callModel` is one completed off-rows call (prepare, gate, stream,
price, report, bounded retry) with no wrapper; `helperCall` binds a helper model
for one scoped call and reads the same `turnText` leaf the run loop reads;
`withLogChannel`/`logFailure` are the whole channel-annotation surface. No
wrapper layer, pass-through helper, re-export shim or dual representation of one
fact survives in the agent core, model handler, logger or the `effect/` SDK.

`main` moved since the 2026-12-02 note's baseline (`3b87fdd` → `7c2a341`): 275
files, +2724/-1916, with the churn concentrated in `src/test-kernel/` and the
`texra` UI (the request-decisions-per-kind refactor #15352, the one-owner sweep
#15351, the debt sweep #15347). As every prior run predicted, that churn left a
residual declaration with no consumer — the one mechanical question this
exhausted theme still answers, asked by the guardrail "Exports are contracts;
default to file-local; a new export needs a consumer in the same PR."

## Landed with this note

**One residual declaration with no consumer, made file-local.**

- `ApprovalDecision`
  (`packages/harness/src/agent/runtime/requests.ts`): a `type` alias
  (`'allow' | 'present' | { action: 'deny'; reason: string }`) read only inside
  its own module — the return type of the same file's `decideApproval`,
  `policyAnswer`, `decideExecutable`, the `deny` helper and the exported
  `operationPermission` (`requests.ts:267`). Introduced by the
  request-decisions-per-kind refactor (#15352). `decideApproval` and
  `operationPermission` themselves stay exported (a test consumer,
  `packages/harness/test/agent/ApprovalPolicy.vitest.ts`, and four internal
  callers that infer the type without naming it),
  and each `.d.ts` references `ApprovalDecision` locally within `requests.ts`, so
  the unexport emits as a local `declare type` with no cross-module name — no
  `TS4023`. Not on any public entry and not in `config/api-reports/`.

## Why this is the whole harvest (the scan, in full)

A full scan over every exported named declaration in the six `packages/*/src`
trees, cross-checked repo-wide (TypeScript references only, docs excluded),
found exactly one declaration with no reference outside its own file that is not
already accounted for:

- `ToolUseOpening` (`loop/runLoop.ts`) is the known genuine cross-module
  `TS4023` case: the exported `RUN_ROW_READS`-family code in a different module
  names it, so it must stay exported (recorded 2026-11-27, 2026-11-30 and
  2026-12-02). Left exported.
- The `commandManifest.ts` trio (`commandKeybindings`,
  `packageCommandContributions`, `packageCommandPalette`) has no `.ts`
  consumer but is read by the build script `scripts/sync-package-contributes.mjs`.
  Not dead — the exports are the script's contract.

A complementary scan for exports consumed only by test files found twenty (e.g.
`RunRegistryInit`, `ResumeRunOptions`, `SessionViewUpdater`, `decideApproval`,
the `APP_STATE`/`REPO_STATE` store schemas). These are legitimate test seams: a
test is a consumer under "a new export needs a consumer," and rewriting a test
to drop one spends the testing budget against the testing-discipline rule
("extend existing suites; a refactor adds no tests; don't churn a test to prove
work"). Left as is.

## Deliberately not widened

A single unexport is below the usual scheduled-run PR size. This run did not
manufacture bulk, for two reasons the guardrails name:

1. **The theme is a verified negative, eleven runs deep.** The structural seams
   are confirmed clean again by a fresh line-by-line read, not a trust of prior
   notes. There is no design problem with multiple instances left to fix here;
   widening by inventing one would be churn.
2. **The adjacent themes are owned by same-day audits.** The layer, data-shapes,
   evening-design, code-debt and responsibility audits each left a note dated
   2026-12-01/02; stepping into their surface the same morning is exactly the
   collision the "several audits run the same morning" caution warns against.

## Open: owner-gated (unchanged)

**Unify the opening message's media onto the stored-by-digest render path all
other messages use** (delete `partsForFile`, `mediaInputParts`, `pdfPageParts`,
the `MediaInputParts` interface). Verified `REAL_NET_GAIN` (-3 elements, ~-40
LoC), but it couples two genuine behavior changes that cannot be split into a
behavior-preserving first step. Full write-up in
[2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md)
"Open: owner-gated". Left for a deliberate, owner-signed change.

## The public SDK entry surface is deliberately curated, not dead

Unchanged: the minority of names re-exported from the published entry files with
no in-repo consumer outside the harness are the public API embedders write
against, tracked on purpose in the api-reports. Further trimming of the entry
surface is the owner-signed work of
[`../architecture/2026-10-21-harness-general-package-design.md`](../architecture/2026-10-21-harness-general-package-design.md),
not a scheduled-run mechanical delete.

## Subagent boundaries

Unchanged from the ten prior runs: a run is already the independent-agent unit
(`executeAgent` / `launchProcessChild`), delegation launches children through
`childLaunch.ts`, a plugin program is a run on a generated script, and the
top-level `task` tool starts an independent top-level run reusing the same
run-as-agent unit. No new split is proposed; a second orchestration layer beside
the run loop is the shape the design doc rules out ("no flow engine").

## Verified dead-ends (recorded so a twelfth run does not re-chase them)

- `runBypasses` (`approvalBypassKind.ts`): refuted 2026-11-25; still refuted.
- `deliveryFamilyOf`, the shared-media-classifier variants, the
  `ScriptDelivery`/store-cleanup outcome triads: refuted and in
  `.agents/docs/refuted-candidates.json`. Unchanged.

## Verified

- Read `main` at `7c2a341`. The one unexport keeps every in-file use and
  crosses no package boundary; `decideApproval` stays exported for its test
  consumer. No persisted, wire or public change.
- `npm run typecheck`, `npm run gate` and `npm run test:changed`: results in the
  PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
