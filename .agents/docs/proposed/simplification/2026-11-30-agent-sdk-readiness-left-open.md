# Agent SDK readiness: what the 2026-11-30 audit landed, and what it left

Date: 2026-11-30
Status: proposed (five behavior-preserving cleanups landed with this note; the
structural theme is a verified negative for the ninth run running, the standing
owner-gated win is unchanged, and one more unexport is confirmed impossible)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`
subdirs), the model handler (`ModelInvoker`, `modelAccess/ModelAccess`,
`run/modelCall`, `ModelRetryGate`, `helperModel`), the logger (`logger/`,
`agent/trace/`) and the public host surface (the `@texra-ai/worldline` entry
files and the `LocalSession`/`Sessions` in `effect/`) — looking for wrapper
layers, pass-through indirection, redundant interfaces, single-caller helpers
that only forward, re-export shims, dead declarations, dual representations of
one fact, and logical units that could run as independent agents. Read against
`main` at `83a6f11`, continuing the eight prior agent-SDK-readiness notes
([2026-11-20](2026-11-20-agent-sdk-readiness-audit.md),
[2026-11-21](2026-11-21-agent-sdk-readiness-shallow-indirection.md),
[2026-11-23](2026-11-23-agent-sdk-readiness-left-open.md),
[2026-11-24](2026-11-24-agent-sdk-readiness-left-open.md),
[2026-11-25](2026-11-25-agent-sdk-readiness-left-open.md),
[2026-11-27](2026-11-27-declarations-with-no-consumer.md),
[2026-11-28](2026-11-28-agent-sdk-readiness-left-open.md),
[2026-11-29](2026-11-29-agent-sdk-readiness-left-open.md)).

## Headline

The SDK surface stays well-aligned, for the ninth run running. The structural
seams the eight prior runs mapped — the two model-call loops, `modelAccess`, the
run loop, delegation, the run registry and lifecycle, child and script runs, turn
accounting, history-query/follow-ups, the logger and trace, host interactions and
requests, the `effect/` SDK, and the public entry files — are all unchanged and
remain verified negatives for load-bearing debt. No wrapper layer, pass-through
helper, re-export shim or dual representation of one fact survives in them, and
the one standing structural win in the area is owner-gated (below).

This run re-swept the mechanical question the guardrail "Exports are contracts;
default to file-local; a new export needs a consumer in the same PR" asks: which
exported declaration has **no consumer anywhere in the repo**? A full scan over
every exported named declaration in the six `packages/*/src` trees, cross-checked
repo-wide with documentation references excluded (docs reference dead symbols by
name, which an earlier draft's scan wrongly counted as live), found the tree as
tight as the 2026-11-27 scan left it: a handful of residual declarations, all
traceable to recently-landed deletions, and no large consolidation.

## Landed with this note

**Five residual declarations with no consumer, deleted or made file-local.**

- `BypassState` (`packages/cli/src/chat/tui/panes/statusBarDisplay.ts`): an
  exported `type BypassState = ReturnType<typeof runBypasses>` with no reader
  anywhere in the repo (the `runBypasses` function it aliased keeps its three
  call sites — `statusBarDisplay.ts:573`, `registerBuiltins.tsx:87`,
  `sessionStatus.ts:118` — and a harness test assertion). Deleted.
- `PLAN_CREDITS_SUMMARY` (`packages/texra/src/ui/copy/modelAccess.ts`): an
  exported one-line copy string ("the plan-credits reminder, named once for
  every provider rather than one row per key") with no reader — the per-provider
  `planCreditsHint` is the live path. Deleted (const + its doc comment).
- `TranscriptExportFormat`
  (`packages/texra/src/controllers/progressView/exportTranscript.ts`): read only
  inside its own module (the `TranscriptExportHost.pickFormat` field). Made
  file-local.
- `SubscriptionUsageWindowSchema`
  (`packages/texra/src/shared/model/subscriptionUsage.ts`): read only inside its
  own module (the derived `SubscriptionUsageWindow` type and the `windows` field
  of the exported `PlanUsageSchema`). Made file-local.
- `SettingEnumChoice` (`packages/texra/src/shared/settingsView/settingRows.ts`):
  read only inside its own module (the `settingEnumChoices` return type). Made
  file-local.

The three unexports are all in the bundled app package `packages/texra`
(`cli` contributed only the deleted `BypassState`, not an unexport); `texra`
is `"private": true` and `cli` publishes only a bundled `dist`, so neither
emits a `.d.ts` and dropping `export` changes nothing a build or another
package sees. The two deletions remove symbols with no repo-wide reference.

## Confirmed impossible (not a candidate for a tenth run)

**`TakenFollowUp` (`shared/session/runRowsShape.ts`) cannot be made
file-local.** The 2026-11-27 note deferred this harness interface to "a harness
public-surface pass if one opens," judging the unexport "most likely safe." This
run opened that pass and tried it: the harness declaration build fails with
`TS4023` — `RUN_ROW_READS` (`shared/session/runRowReads.ts:143`) is exported and
uses `TakenFollowUp`, so the name must stay exportable. It is part of the
exported surface transitively (`PendingFollowUps` → `SharedRunRows`, and
`RUN_ROW_READS`), not a dead export. Leave exported. `ToolUseOpening`
(`runLoop.ts`) and `ContextReplace` (`runFacts.ts`) are the same case, already
recorded 2026-11-27.

## The public SDK entry surface is deliberately curated, not dead

A scan of the re-exports from the published entry files found a minority of
names on `@texra-ai/worldline` and on `@texra-ai/worldline/schemas` with no
in-repo consumer outside the harness (roughly a quarter and a tenth; the exact
fraction depends on how re-export lines are counted, so treat the figures as
indicative, not a census). **These are not dead.** They are the
public API embedders write against, tracked on purpose in the api-reports
(`config/api-reports/`, `packages/{harness,llm}/docs/api/`); "no in-repo
consumer" is the expected state of an SDK contract. The two deliberate surface
cuts already made this month (#15244 "twenty SDK names no consumer reads",
#15252 "nineteen more") curated exactly this set with the owner's breaking-change
latitude; what remains is what those passes kept. Further trimming of the entry
surface is the open work of
[`../architecture/2026-10-21-harness-general-package-design.md`](../architecture/2026-10-21-harness-general-package-design.md),
an owner-signed public-surface design, not a scheduled-run mechanical delete.

## Open: owner-gated (unchanged from 2026-11-29)

**Unify the opening message's media onto the stored-by-digest render path all
other messages use** (delete `partsForFile`, `mediaInputParts`, `pdfPageParts`,
the `MediaInputParts` interface). Verified `REAL_NET_GAIN` (-3 elements, ~-40
LoC), but it couples two genuine behavior changes that cannot be split into a
behavior-preserving first step — the opening's image sizing would move from the
bound model's protocol limit to min-across-protocols (reversing the deliberate
per-path decision in
[2026-11-19-layer-audit-left-open.md](2026-11-19-layer-audit-left-open.md)), and
its row representation would move from inline `StoredInputPart`s to the
follow-up's `StoredMedia`-on-row shape. Full write-up in
[2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md)
"Open: owner-gated". Left for a deliberate, owner-signed change.

## Verified dead-ends (recorded so a tenth run does not re-chase them)

- `runBypasses` (`approvalBypassKind.ts`) hand-spelling its three keys: its
  return type `Record<ApprovalBypassKind, boolean>` already makes adding a kind a
  compile error there, so iterating the owner would trade an exhaustiveness the
  type gives for an `as` cast. Refuted 2026-11-25; still refuted.
- The run-kind → delivery-family owner (`deliveryFamilyOf`), the three
  shared-media-classifier variants, and the `ScriptDelivery`/store-cleanup
  outcome triads: all refuted in the 2026-11-25 and 2026-11-29 notes and in
  `.agents/docs/refuted-candidates.json`. Unchanged.

## Subagent boundaries

Unchanged from the eight prior runs: a run is already the independent-agent unit
(`executeAgent` / `launchProcessChild`), delegation launches children through
`childLaunch.ts`, and a plugin program is a run on a generated script. The
top-level `task` tool (#15311) now starts an independent top-level run, which is
the one new independent-agent affordance since the last run — and it reuses the
same run-as-agent unit rather than adding an orchestration layer. No new split is
proposed; a second orchestration layer beside the run loop is the shape the
design doc rules out ("no flow engine").

## Verified

- Read `main` at `83a6f11`. The two deletions remove symbols with no repo-wide
  reference (scripts and config included); the three unexports keep every in-file
  use and touch no package the symbol crosses. No persisted, wire or public
  change: `check:api-report` reports the exports unchanged.
- `npm run typecheck` passed across all 8 projects, including the harness
  declaration build (which is what proved `TakenFollowUp` must stay exported).
- `npm run gate` and `npm run test:changed`: results in the PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
</content>

</invoke>
