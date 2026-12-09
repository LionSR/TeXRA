# Agent SDK readiness: the 2026-12-09 run (fourteenth), one retry-wait message fact deduped; two single-caller seams declined

Date: 2026-12-09
Status: proposed (one two-owner fact landed with this note; the structural theme
is again a verified negative; two single-caller candidates a fresh independent
read raised are declined here with evidence so a fifteenth run skips them; the
rest of the SDK-surface open list stays owner-gated)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`,
`historyQuery/` subdirs), the model handler (`ModelInvoker`,
`modelAccess/ModelAccess`, `run/modelCall`, `ModelRetryGate`, `helperModel`), the
logger (`logger/`, `agent/trace/`) and the public host surface (the
`@texra-ai/worldline` entry files and the `LocalSession`/`Sessions` in `effect/`),
looking for wrapper layers, pass-through indirection, redundant interfaces,
single-caller helpers that only forward, re-export shims, dead declarations, dual
representations of one fact, and logical units that could run as independent
agents. Read against `main`, continuing the thirteen prior agent-SDK-readiness
notes (2026-11-20 … 2026-12-08), the implemented audit
([`../../implemented/simplification/2026-11-16-sdk-readiness-audit.md`](../../implemented/simplification/2026-11-16-sdk-readiness-audit.md)),
and the SDK-surface sweep's open list
([2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md)).

## Headline

The structural SDK surface stays well-aligned, for the fourteenth run running.
Two independent fresh reads (the agent core; the model handler, logger and
trace) — not a trust of the prior notes — again find no wrapper layer,
pass-through module, re-export shim or dual representation of one fact beyond
what the open lists already record, with one exception landed here: a model
retry-wait log message worded identically in the two resend loops.

The agent-core read re-examined and dropped twelve candidates (each with a real
second consumer, real encapsulated logic, a documented union-narrowing seam, or
a legitimate test default): `observeBackground`, `offeredBy`,
`resolveActivations`, `keepsDirectToolCalls`, `bindRoute`'s deferred
`readSettings`, `guardedToolCall`'s test-exercised defaults, the delegation child
helpers shared by `AgentTool` and `SelfTool`, `estimateMessageTokens`, `toBase64`,
the two `HISTORY_QUERY_*` caps, `routeFailureOf`, and `chainedContinuation`. The
model/logger/trace read confirmed no dead `BoundModel` field and no dead trace
export, and cleared `callModel`'s varied `debug`/`binding`/`retries`/`settings`/
`attribution` params, the two-caller `observeBackground`/`reasoningOf`/`commonOf`/
`settingsOf`/`routeFailureOf`/`routePolicies`, and the `logSink` readers used by
the test kernel. The evidence for each is in the run's scouting; none is
re-chased here.

## Landed with this note

**The automatic-resend wait message has one owner.** The debug line
`Model request failed; automatic retry in ${delayMs}ms.` was worded identically
in both resend loops — the off-rows call loop
(`packages/harness/src/agent/runtime/run/modelCall.ts`, inside
`Schedule.modifyDelay`) and the in-flight turn loop
(`packages/harness/src/agent/runtime/ModelInvoker.ts`, the automatic-resend
branch). Both already read their pause from `resendDelayMs`
(`ModelRetryGate.ts`); the format string beside it was the one duplicated fact.
Adding `resendWaitMessage(delayMs)` beside `resendDelayMs` and calling it from
both sites gives the wording one owner. No behavior change: `modelCall` still
`call.debug`s the line and sleeps `delayMs`; `ModelInvoker` still `logger.debug`s
it with `{ data: failure.error.message }`. `resendWaitMessage` is module-internal
(like `resendDelayMs`, not re-exported from any entry), so no api-report changes.
This is the pair kind the repo's `check:fact-spread` doctrine targets — one fact,
one representation. **No "Needs your eye" line: it only moves a duplicated log
string to a single owner, no behavior and no surface change.**

## Declined this run (a fifteenth run should not re-chase these)

A fresh independent read of the model handler and logger raised two single-caller
seams; each is declined on verification, not on the prior notes' word.

1. **Inlining `logContextManagementEvent`
   (`packages/harness/src/agent/trace/traceLogs.ts`).** One caller
   (`ModelInvoker.ts`, the output-budget clamp), body a single `trace.info(text,
   { messageType: MESSAGE_TYPES.CONTEXT_MANAGEMENT, data })`. Looks like a pure
   literal-binding forwarder, but inlining is not net-negative: it would spread
   the `MESSAGE_TYPES.CONTEXT_MANAGEMENT` literal and a `ContextManagementData`
   `satisfies`/import into the 800-line `ModelInvoker`, and it would strip the
   function's documented security invariant ("builds `text` and `data` from token
   counts, never from provider or tool text, so no secret can reach this row;
   keep it that way"), which is exactly the kind of small-interface, non-obvious
   property a named seam should carry. Element-neutral at best; keep the seam.

2. **Inlining `routeCredential`
   (`packages/harness/src/agent/runtime/modelAccess/credentials.ts`).** One caller
   (`binding.ts`), body `route.kind === 'api-key' ? apiKeyCredential(route) :
   subscriptionCredential(route.plan)`. Inlining would move the `CredentialRoute`
   union-narrowing dispatch out of `credentials.ts` — which owns "which credential
   a route bills", beside `apiKeyCredential` and `subscriptionCredential` — and
   into `binding.ts`. That worsens separation to save one indirection; the seam is
   deliberate. Keep.

## Still open on the SDK-surface list (owner-gated or out of theme)

From [2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md),
unchanged by this run:

- **Item 2 — `JsonStore.open`/`set` fail with a hidden `JsonFileFailed`.**
  Deliberately left: a file-local tagged error the port abstracts, with an
  explicit comment that the class "is not part of the surface". Exporting it from
  `./node` overrides a reasoned design decision — an owner's call.
- **Item 4 — `SubscriptionSessionStatus` restates two fields of
  `SubscriptionSession`, mutable.** A data-shape dedup in `packages/llm` and a
  public llm-surface change; belongs to the data-shapes audit.

## Open: owner-gated (unchanged)

Unify the opening message's media onto the stored-by-digest render path
(`partsForFile`, `mediaInputParts`, `pdfPageParts`, `MediaInputParts`): verified
`REAL_NET_GAIN` but couples two behavior changes with no behavior-preserving
first step. Write-up in
[2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md).
The one in-scope duplication (the media-capability rule written across
`run/mediaInput.ts` and `FollowUps.ts`) stays refused: `MEDIA-one-capability-classifier`
in `.agents/docs/refuted-candidates.json`.

## Subagent boundaries

Unchanged from the thirteen prior runs: a run is already the independent-agent
unit (`executeAgent` / `launchProcessChild`); delegation launches children
through `childLaunch.ts`; a plugin program is a run on a generated script; and
the top-level `task` tool starts an independent top-level run reusing the same
run-as-agent unit. No new split is proposed; a second orchestration layer beside
the run loop is the shape the design doc rules out ("no flow engine").

## Verified

- Read `main`. The one landed change keeps both call sites' behavior (same debug
  text, same `delayMs` sleep, same `{ data }` payload where it was passed); both
  sites already imported from `ModelRetryGate`, so no new import line;
  `resendWaitMessage` is module-internal, so no api-report diff.
- `npm run gate` and `npm run test:changed`: results in the PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
