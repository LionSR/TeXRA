# Agent SDK readiness: the 2026-12-15 run (fifteenth), three exports/helpers whose last consumer is gone

Date: 2026-12-15
Status: proposed (one theme landed with this note — "an export whose consumer
is gone, made file-local or inlined", three instances across the agent core,
the model handler and the public surface; a fourth candidate
(`DatabaseAggregateClosed`) was checked and kept, because the public
durable-protocol guide documents it; the structural SDK surface is again a
verified negative beyond these; the owner-gated open item is unchanged)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`
subdirs), the model handler (`ModelInvoker`, `modelAccess/*`, `run/modelCall`,
`resend`, `helperModel`), the logger (`logger/`, `agent/trace/`) and the public
host surface (the `@texra-ai/worldline` entry files and `effect/sessions`) —
looking for wrapper layers, pass-through indirection, redundant interfaces,
single-caller helpers that only forward, re-export shims, dead declarations,
dual representations of one fact, and logical units that could run as
independent agents. Read against `main` at `a066842`, continuing the fourteen
prior agent-SDK-readiness notes (2026-11-20 … 2026-12-09) and the SDK-surface
sweep's open list
([2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md)).
Three fresh independent reads (agent core; model handler + logger + trace;
public surface + session layer) carried the structural read, each against
`main` rather than the prior notes' word.

## Headline

The structural SDK surface stays well-aligned, for the fifteenth run running:
no wrapper layer, pass-through module, re-export shim or dual representation of
one fact survives beyond the owner-gated item below. What this run found is a
single, nameable design problem with more than one instance — **an export (or
a once-shared helper) whose last consumer is gone** — the repo's "Exports are
contracts: default to file-local; a new export needs a consumer" rule. The
last two days' retry/model-call consolidations (the `ModelRetryGate` deletion;
#15537's export trim) left three such residues, in the three areas this review
covers. Fixing every instance is this note's theme. A fourth candidate,
`DatabaseAggregateClosed`, looked the same but is kept (see below): the public
durable-protocol guide documents it.

## Landed with this note (one commit each)

1. **`RecordedRequestSchema` is file-local.**
   (`packages/harness/src/agent/runtime/run/recordedRequest.ts`.) Exported, but
   its only reader is `recordedTurn` in the same file; nothing imports it and
   it is on no api-report. Dropped the `export`. Harness-internal, no surface
   diff.
2. **The jittered backoff is inlined into the resend it serves.**
   (`packages/harness/src/utils/core/backoffSchedule.ts` →
   `agent/runtime/resend.ts`.) `jitteredExponentialBackoffMs` had one caller
   after `ModelRetryGate` was deleted, and its doc still claimed it was "shared
   by every retry/backoff loop … so the jitter formula only exists once" — a
   comment now false. The formula moved into `resendDelayMs` (its sole site)
   unchanged: `RESEND_BASE_MS * 2^(failures-1)`, capped, ±20 % jitter, capped
   again; `Math.max(0, failures - 1)` is kept (the `Schedule.modifyDelay`
   caller can pass `attempt === 0`), the `Math.max(0, baseMs)` guard dropped
   (the base is the literal `RESEND_BASE_MS`). Behavior-identical. The refused
   candidate `EFF-ADOPT-jitter-helper-stays` (do not fold the ±20 % formula into
   `Schedule.jittered`) still holds; its entry is rewritten to point at the
   inline formula's new home, as the audit rules require.
3. **`CellError` and `RunHistoryRefused` leave the plugin surface.**
   (`packages/harness/src/tools/pluginSurface.ts`.) Both were re-exported from
   `./plugins`, each with zero consumers in any package and named by no exported
   plugin signature (their users — `RunCell.append`'s channel, `EndError`,
   `LoopError`, `InvokeError`, and the run-history refusal builders — are all
   harness-internal; the one external `RunHistoryRefused` reference is a test
   that imports the defining module, not the `./plugins` surface). Dropped from
   the re-export; both stay exported from their own modules for internal use.
   (`RunHistoryRefused` was first kept on a wrong justification; a review of this
   PR noted its test import is of the module, not the surface, so it falls under
   the same rule as `CellError`.)

**No "Needs your eye" line.** Every change is behavior-preserving: two drop
dead re-export names, one drops a dead `export` keyword, one inlines a
single-caller pure formula with identical math. `npm run typecheck`
(declaration emit, the TS4023 check) passes, and `npm run docgen` regenerated
the `harness.plugins` api-report (−2, `CellError` and `RunHistoryRefused`) with
no other surface drift.

## Declined this run (a sixteenth run should not re-chase these)

Each fresh read raised candidates that do not survive:

- **Duplicated `RouteUnavailable` message strings.** `Model ${x} is not
  registered` (`modelAccess/binding.ts`, `modelAccess/ModelAccess.ts`) and
  `Model "${x.label}" has no direct API-key provider.` (`binding.ts`,
  `credentials.ts`). Extracting a six-word sentence to a shared const is
  net-neutral at best and arguably less readable; the conditions are owned
  where they are raised. Report-only.
- **`entryMessage` / `entryChannel` exports** (`logger/logSink.ts`): used
  in-file by `entryLine`/`entryDetail` and externally only by a test seam
  (`src/test-kernel/support/logSinkCapture.ts`). Kept per the test-seam rule.
- **The three-way `readCause` re-raise switches** (`ModelInvoker.ts` ×2,
  `loop/toolUseDispatch.ts`): union-narrowing dispatch whose arms differ
  materially per site; `readCause` already owns the classification. Not a dup.
- **`DatabaseAggregateClosed` on `./schemas`** — looks like a dead re-export
  (no public store signature names it; the one repo type reference is a
  `.toBe('DatabaseAggregateClosed')` string assertion). This run first dropped
  it, but a review showed the public durable-protocol guide
  (`docs/api/durable-protocol.md`, failure mode **S5**) and the README link to
  its schema reference, so the export backs a documented public concept. Kept,
  and the drop reverted — deleting the public doc to justify an export trim
  would be the wrong direction, and belongs to an owner if ever taken.
- **~130 other "unimported" entry exports** (`RunServices`, `PlatformServices`,
  `StorageInventory`, `FactKinds`, `DefineToolOptions`, `ToolCatalogShape`,
  `NativeEntryModule`, most schema/transcript types): each is named by another
  exported signature (so forgotten-exports keeps it), or is a deliberately
  documented external-author contract (`NativeEntryModule`). Un-exporting the
  first group fails declaration emit (the TS4023 family the 2026-12-04/08 notes
  recorded for `ToolUseOpening`/`OpeningError`); the second is owner-gated.
- The agent core, delegation input-field tables, backoff siblings
  (`cappedBackoff`, `randomizedExponentialBackoff` — still multi-caller),
  `flattenError`/`raisedBy`, and the `logSink` render→redact→truncate ordering
  carry real consumers or load-bearing invariants; untouched.

Not touched because another PR owns it: the "validation model"
(`ValidationModel`, `routeDecision.ts`) is being removed by open PR #15549.

## Still open on the SDK-surface list (owner-gated or out of theme)

Unchanged by this run:

- **`JsonStore.open`/`set` fail with a hidden `JsonFileFailed`** (SDK-surface
  item 2): a file-local tagged error the port abstracts, kept off the surface
  on purpose. An owner's call.
- **`SubscriptionSessionStatus` restates two fields of `SubscriptionSession`**
  (item 4): a data-shape dedup in `packages/llm` and a public llm-surface
  change; the data-shapes audit's territory.
- **Unify the opening message's media onto the stored-by-digest render path**
  (`partsForFile`, `mediaInputParts`, `pdfPageParts`): verified `REAL_NET_GAIN`
  but couples two behavior changes with no behavior-preserving first step.
  Owner-gated; write-up in
  [2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md).

## Subagent boundaries

Unchanged from the fourteen prior runs: a run is already the independent-agent
unit (`executeAgent` / `launchProcessChild`); delegation launches children
through `childLaunch.ts`; a plugin program is a run on a generated script; and
the top-level `task` tool starts an independent top-level run reusing the same
run-as-agent unit. No new split is proposed; a second orchestration layer
beside the run loop is the shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `a066842`. Consumer counts for each landed change confirmed by
  repo-wide `rg` (`RecordedRequestSchema`, `jitteredExponentialBackoffMs`,
  `CellError`, `RunHistoryRefused`); `ModelRetryGate` is absent from the tree.
  `DatabaseAggregateClosed` was checked, found documented in the public
  durable-protocol guide, and left exported.
- `npm run typecheck` (root + all packages, declaration emit) passes — the two
  un-exported plugin types are reachable from no public signature.
  `npm run docgen` regenerated the `harness.plugins` api-report and `docs/api`
  with only the two intended removals. `npm run gate` (lint, invariants, docs,
  typecheck, format, effect diagnostics) and `npm run test:changed` pass;
  results in the PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
