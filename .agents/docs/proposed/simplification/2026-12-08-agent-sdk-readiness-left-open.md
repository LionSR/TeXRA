# Agent SDK readiness: the 2026-12-08 run (thirteenth), one result-shape dedup; three candidates refuted

Date: 2026-12-08
Status: proposed (one public-surface dedup landed with this note; the
structural theme is a verified negative for the thirteenth run running; three
candidates a fresh independent read raised are refuted here with evidence so a
fourteenth run skips them; the rest of the SDK-surface open list stays
owner-gated)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`
subdirs), the model handler (`ModelInvoker`, `modelAccess/ModelAccess`,
`run/modelCall`, `ModelRetryGate`, `helperModel`), the logger (`logger/`,
`agent/trace/`) and the public host surface (the `@texra-ai/worldline` entry
files and the `LocalSession`/`Sessions` in `effect/`) — looking for wrapper
layers, pass-through indirection, redundant interfaces, single-caller helpers
that only forward, re-export shims, dead declarations, dual representations of
one fact, and logical units that could run as independent agents. Read against
`main` at `0f17674`, continuing the twelve prior agent-SDK-readiness notes
(2026-11-20 … 2026-12-04) and the SDK-surface sweep's open list
([2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md)).

## Headline

The structural SDK surface stays well-aligned, for the thirteenth run running.
A fresh independent read of the agent core, the model handler, the logger and
the public entry files — not a trust of the prior notes — again finds no wrapper
layer, pass-through helper, re-export shim or dual representation of one fact
beyond what the open lists already record. The remaining public `Error` failure
channels are all the deliberately-left ports whose hosts fail differently
(`ChildRunsShape`, `RunInbox`, `RunRecords`, `ConfigStore`, `ApprovalHandler`,
`HostPresentation`, a tool's `ITool`/`DefinedTool` `E`) plus the one owner-gated
`JsonStore` (SDK-surface item 2, below).

What this run landed is a single public-surface dedup that needs no owner-signed
design call and adds no new public name: a result union on `./host` that named
one case twice.

## Landed with this note

**`deleteStorageInventory`'s result names the `failed` case once.**
(`packages/harness/src/controllers/session/projectDatabase.ts`; SDK-surface open
item 6.) The `remove` helper returns a `failed` outcome from two sites — an item
no longer listed in a fresh read, and a caught deletion error — so the inferred
result item type was a four-member union with two structurally identical
`failed` members, rendered literally on the `./host` api-report as
`{ message; outcome: "failed"; path } | { message; outcome: "failed"; path } | …`.
Annotating `remove`'s return as the three-member union it actually produces
(`deleted` | `kept` | `failed`, the last the only one carrying a `message`)
collapses the duplicate. The union is written inline, not as a named type and
with the same mutable members the inferred type had (no `readonly` added), so no
new public name and no mutability change; the `./host` report loses the repeated
`failed` member and the vestigial `message?: undefined` the old union printed on
its `deleted`/`kept` members (a union artifact no caller read), and nothing else.
The `pruneStorage` caller (`packages/cli/src/runtime/pruneStorage.ts`) narrows on
`outcome` exactly as before. `deleted` and `kept` stay separate members so that
caller's `deleted`/`kept`/`else` narrowing keeps working — merging them into one
`'deleted' | 'kept'` member was observed to break the discriminant narrowing
(`tsc --checkers 8` reports TS2339 on `message` in the `else`, reproduced twice:
TypeScript does not here subtract each checked literal from the union-typed
discriminant across the `else if` chain, so the merged member survives into the
`else`). No behavior change; the one api-report line is the only surface diff.
**No "Needs your eye" line needed — it only makes an existing public signature
honest.**

## Refuted this run (a fourteenth run should not re-chase these)

A fresh independent structural read raised three candidates; each is refused on
verification, not on the prior notes' word.

1. **Un-exporting `ToolUseOpening` and `OpeningError`
   (`packages/harness/src/agent/runtime/loop/runLoop.ts:107`, `:275`).** Both are
   referenced only inside `runLoop.ts` by text, but both are named by the
   exported `openToolUse` (its explicit return annotation
   `Effect.fn.Return<ToolUseOpening, OpeningError, TurnServices>`, `runLoop.ts:334`)
   and flow cross-module into the exported `executeAgent` through
   `AgentOpeningError = Effect.Error<ReturnType<typeof openAgent>>`
   (`executeAgent.ts:329`, used at `:352`). Un-exporting them was verified
   empirically to fail declaration emit: `pnpm --filter @texra-ai/worldline
   typecheck` reports `executeAgent.ts: error TS4023: Exported variable
   'openAgent' has or is using name 'ToolUseOpening' from external module
   "…/loop/runLoop" but cannot be named.` (TS4023 names `openAgent`, a
   module-local `const` at `executeAgent.ts:237`, not because it is exported but
   because its type is reachable from the exported `executeAgent` through
   `AgentOpeningError`; TypeScript labels such a const "Exported variable" in this
   diagnostic, as the 2026-12-04 note also recorded. The quoted text is tsc's
   verbatim output.) This extends the 2026-12-04 note, which
   established the `ToolUseOpening` blocker, to `OpeningError`, which has the
   identical cross-module constraint through `AgentOpeningError`. Both must stay
   exported.

2. **The "duplicate" export of `RouteUnavailable` from both `index.ts:104`
   (root) and `host.ts:164`.** Not redundant: each entry that names it in a
   signature also exports it. The root's `HeldRun.modelSwitchDisabledReason`
   names `RouteUnavailable` (added 2026-12-04), and the `./host` surface's
   `CallFailure = ModelError | RouteUnavailable`
   (`config/api-reports/harness.host.api.md`) names it too. The two entries are
   separate module graphs, so a type named by a signature on each must be
   exported from each. `host.ts`'s stated invariant is that no signature on
   another entry names a type that _only_ `host.ts` exports; `RouteUnavailable`
   is on both entries, so the invariant is not engaged and nothing is to drop.
   (2026-12-14: superseded. The forgotten-exports check,
   `packages/harness/scripts/forgotten-exports.mjs`, reads every entry's
   exports as one surface, and `./host` signatures already name types only
   another entry exports, such as `ownKeyCredential`'s `SettingsStores` from
   `./plugins`. `./host` dropped its copy; the root's stays.)

3. **Un-exporting the test-only seams `decideApproval`
   (`agent/runtime/requests.ts:111`), `ResumeRunOptions`
   (`agent/runtime/resumeRun.ts:60`), `entryChannel` and `entryMessage`
   (`logger/logSink.ts:89`, `:101`).** Each is in-file-only except for a single
   test import (`test/agent/ApprovalPolicy.vitest.ts`,
   `src/test-kernel/agent/runtime/resumeRun.vitest.ts`,
   `src/test-kernel/support/logSinkCapture.ts`). These are legitimate test seams,
   as the 2026-12-04 note already recorded for `decideApproval`; the testing
   discipline keeps the tests rather than churning them to shave an export.

## Still open on the SDK-surface list (owner-gated or out of theme)

From [2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md),
after item 6 landed here:

- **Item 2 — `JsonStore.open`/`set` fail with a hidden `JsonFileFailed`.**
  Deliberately left: a file-local tagged error the port abstracts, with an
  explicit comment that the class "is not part of the surface". Exporting it from
  `./node` overrides a reasoned design decision — an owner's call.
- **Item 4 — `SubscriptionSessionStatus` restates two fields of
  `SubscriptionSession`, mutable.** A data-shape dedup in `packages/llm` and a
  public llm-surface change; belongs to the data-shapes audit.
- **Item 5 — settings-row constants' TSDoc.** Landed 2026-12-06.

## Open: owner-gated (unchanged)

Unify the opening message's media onto the stored-by-digest render path
(`partsForFile`, `mediaInputParts`, `pdfPageParts`, `MediaInputParts`): verified
`REAL_NET_GAIN` but couples two behavior changes with no behavior-preserving
first step. Write-up in
[2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md).

## Subagent boundaries

Unchanged from the twelve prior runs: a run is already the independent-agent unit
(`executeAgent` / `launchProcessChild`); delegation launches children through
`childLaunch.ts`; a plugin program is a run on a generated script; and the
top-level `task` tool starts an independent top-level run reusing the same
run-as-agent unit. No new split is proposed; a second orchestration layer beside
the run loop is the shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `0f17674`. The one landed change keeps every in-file and
  cross-module use; the `pruneStorage` caller narrows unchanged; no new public
  name and no mutability change (the annotation keeps the members mutable, as the
  inferred type was). The removed `message?: undefined` on the `deleted`/`kept`
  members was a union artifact, not a field a caller read.
- The TS4023 refutation (item 1) was reproduced by temporarily un-exporting both
  types and running `pnpm --filter @texra-ai/worldline typecheck`.
- `npm run typecheck` (root + all packages), `npm run docgen` (api-report and
  `docs/api` regenerated), `npm run gate` and `npm run test:changed`: results in
  the PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
