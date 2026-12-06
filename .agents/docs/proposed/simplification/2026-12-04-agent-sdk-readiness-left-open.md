# Agent SDK readiness: the 2026-12-04 run (twelfth), two failure channels named

Date: 2026-12-04
Status: proposed (two public failure-channel narrowings landed with this note,
each its own commit flagged "Needs your eye"; the structural theme is a verified
negative for the twelfth run running; a prior note's `TS4023` attribution for
`ToolUseOpening` is corrected here; the rest of the SDK-surface open list stays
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
`main` at `33b4198`, continuing the eleven prior agent-SDK-readiness notes
(2026-11-20 … 2026-12-03) and the SDK-surface sweep's open list
([2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md)).

## Headline

The structural SDK surface stays well-aligned, for the twelfth run running. A
fresh line-by-line read of the agent core, the model handler and the logger
entry — not a trust of the prior notes — again finds no wrapper layer,
pass-through helper, re-export shim or dual representation of one fact. A fresh
mechanical scan over every exported named declaration in `agent/runtime`,
`agent/trace`, `logger/` and `effect/`, cross-checked repo-wide (TypeScript
references only), found **zero** dead exports beyond the two already accounted
for (`ToolUseOpening`, below, and `decideApproval`, whose consumer is
`packages/harness/test/agent/ApprovalPolicy.vitest.ts` — a legitimate test seam).

What this run did land is the two actionable items from the 2026-12-03
SDK-surface open list that are a pure win for an embedder and need no
owner-signed design call beyond the public-surface flag the 1.0 process already
provides: **public failure channels that name the tagged error they raise, in
place of an opaque `Error`.** This is the same theme #15355 landed
(`requestToolEditApproval`, `approvedWriteConflict`), carried to the two members
that sweep left for the owner because they were out of its scope — not because
they were refused.

## Landed with this note

**1. `SubscriptionPreference.set` names its real failure
(`ConfigWriteFailed | StateWriteFailed`).** Was `ConfigWriteFailed | Error`
(`packages/harness/src/model/subscriptionAccess.ts`). Its body returns
`Settings.set`, whose failure is exactly `ConfigWriteFailed | StateWriteFailed`
(`packages/harness/src/shared/config/settings.ts`), and both tagged errors are
already rendered on the `./host` surface (`setModelEnabled` already names
`StateWriteFailed`). So this is a pure narrowing: no new export, no invariant
change, the api-report line for `SubscriptionPreference` the only surface diff.
An embedder can now `catchTag('StateWriteFailed')` on a preference write.
(SDK-surface open item 3.) **No "Needs your eye" line needed — it only makes an
existing public signature honest.**

**2. `HeldRun.modelSwitchDisabledReason` names its real failure
(`RouteUnavailable`).** Was `Error` (`packages/harness/src/effect/sessionReads.ts`).
Its one implementation, `heldRun`, is
`run.controls?.modelSwitchDisabledReason(model) ?? Effect.undefined`, and
`RunControls.modelSwitchDisabledReason` is typed `RouteUnavailable`
(`packages/harness/src/agent/runtime/runs.ts`), so the member already _raises_
only `RouteUnavailable`. `HeldRun` is on the **root** entry, and `RouteUnavailable`
was exported only from `./host`; `./host` states that no signature on another
entry names a type only it exports. So narrowing the member required adding
`RouteUnavailable` to the root entry (`packages/harness/src/index.ts`), beside
`HeldRun`. (SDK-surface open item 1.) **Needs your eye:** this adds
`RouteUnavailable` to the primary published entry — a root-surface addition. It
is its own commit and can be dropped; dropping it means reverting the member to
`Error` too, since the invariant forbids the narrowed member without the export.

## Correction to the prior notes: the `ToolUseOpening` blocker

Three prior notes (2026-11-27, 2026-11-30, 2026-12-02, repeated 2026-12-03) kept
`ToolUseOpening` (`packages/harness/src/agent/runtime/loop/runLoop.ts`) exported
as "the known genuine cross-module `TS4023` case: the exported
`RUN_ROW_READS`-family code in a different module names it." **That attribution
is now wrong** — `RUN_ROW_READS` (`shared/session/runRowReads.ts`) does not name
`ToolUseOpening`, and a repo-wide search finds the interface referenced only
inside `runLoop.ts` itself.

The conclusion (it must stay exported) still holds, for a different reason this
run verified empirically: unexporting it and running `pnpm --filter
@texra-ai/worldline typecheck` fails with
`executeAgent.ts(270,7): error TS4023: Exported variable 'openAgent' has or is
using name 'ToolUseOpening' ... but cannot be named.` The blocker is the export
chain in `executeAgent.ts`, not `RUN_ROW_READS`. `openAgent` (line 270) is a
module-local `const`, not itself exported; TypeScript labels it "Exported
variable" because its type is reachable from the exported `executeAgent`
(line 384) through the `OpenedAgent` alias (line 312). `openToolUse`
(`runLoop.ts`) is exported and annotates its return as `ToolUseOpening`, so it is
flagged too. Either way the interface is named by the exported surface and must
stay exported. A thirteenth run should not re-chase this.

## Still open on the SDK-surface list (owner-gated or out of theme)

From [2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md),
after items 1 and 3 landed here:

- **Item 2 — `JsonStore.open`/`set` fail with a hidden `JsonFileFailed`.**
  Deliberately left. The code carries an explicit comment that the reason's
  class "is not part of the surface" (`jsonStore.ts`), and `JsonFileFailed` is a
  file-local tagged error representing an internal parse failure the port
  abstracts. Exporting it from `./node` overrides a reasoned design decision, not
  an oversight; that is an owner's call, not a scheduled run's.
- **Item 4 — `SubscriptionSessionStatus` restates two fields of
  `SubscriptionSession`, mutable.** A data-shape dedup in `packages/llm`, and a
  public llm-surface change: making `email`/`accountId` a readonly `Pick` risks
  the `texra` consumer that does `SubscriptionAccount extends
  SubscriptionSessionStatus`. Belongs to the data-shapes audit, not the
  failure-channel theme.
- **Item 5 — settings-row constants carry no TSDoc.** Landed 2026-12-06:
  docgen renders a row's `description` as its summary. A docgen change
  (`scripts/check-api-report.mjs` rendering a row's `description` as its summary),
  which regenerates many reports. Tooling change, left for a deliberate pass.
- **Item 6 — `deleteStorageInventory`'s result names `failed` twice.** Waits for
  a caller that names the extracted type.

## Open: owner-gated (unchanged)

Unify the opening message's media onto the stored-by-digest render path
(`partsForFile`, `mediaInputParts`, `pdfPageParts`, `MediaInputParts`): verified
`REAL_NET_GAIN` but couples two behavior changes with no behavior-preserving
first step. Full write-up in
[2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md).

## Subagent boundaries

Unchanged from the eleven prior runs: a run is already the independent-agent unit
(`executeAgent` / `launchProcessChild`); delegation launches children through
`childLaunch.ts`; a plugin program is a run on a generated script; and the
top-level `task` tool (#15311) starts an independent top-level run reusing the
same run-as-agent unit. No new split is proposed; a second orchestration layer
beside the run loop is the shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `33b4198`. The two narrowings keep every in-file and
  cross-module use; both members already _raised_ only the narrowed error, so no
  caller's error handling changes. `RouteUnavailable` is additive on root.
- `pnpm --filter @texra-ai/worldline typecheck` (no `TS4023`), `npm run docgen`
  (api-reports and `docs/api` regenerated), `npm run gate` and
  `npm run test:changed`: results in the PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
