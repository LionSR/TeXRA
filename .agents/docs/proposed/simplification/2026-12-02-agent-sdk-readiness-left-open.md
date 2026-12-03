# Agent SDK readiness: what the 2026-12-02 audit landed, and what it left

Date: 2026-12-02
Status: proposed (six behavior-preserving unexports landed with this note; the
structural theme is a verified negative for the tenth run running, the standing
owner-gated win is unchanged, and the genuinely cross-module `TS4023` names stay
exported)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`
subdirs), the model handler (`ModelInvoker`, `modelAccess/ModelAccess`,
`run/modelCall`, `ModelRetryGate`, `helperModel`), the logger (`logger/`,
`agent/trace/`) and the public host surface (the `@texra-ai/worldline` entry
files and the `LocalSession`/`Sessions` in `effect/`) — looking for wrapper
layers, pass-through indirection, redundant interfaces, single-caller helpers
that only forward, re-export shims, dead declarations, dual representations of
one fact, and logical units that could run as independent agents. Read against
`main` at `3b87fdd`, continuing the nine prior agent-SDK-readiness notes
([2026-11-20](2026-11-20-agent-sdk-readiness-audit.md),
[2026-11-21](2026-11-21-agent-sdk-readiness-shallow-indirection.md),
[2026-11-23](2026-11-23-agent-sdk-readiness-left-open.md),
[2026-11-24](2026-11-24-agent-sdk-readiness-left-open.md),
[2026-11-25](2026-11-25-agent-sdk-readiness-left-open.md),
[2026-11-27](2026-11-27-declarations-with-no-consumer.md),
[2026-11-28](2026-11-28-agent-sdk-readiness-left-open.md),
[2026-11-29](2026-11-29-agent-sdk-readiness-left-open.md),
[2026-11-30](2026-11-30-agent-sdk-readiness-left-open.md)).

## Headline

The SDK surface stays well-aligned, for the tenth run running. The structural
seams the nine prior runs mapped — the two model-call loops, `modelAccess`, the
run loop, delegation, the run registry and lifecycle, child and script runs, turn
accounting, history-query/follow-ups, the logger and trace, host interactions and
requests, the `effect/` SDK, and the public entry files — are all verified
negatives for load-bearing debt. No wrapper layer, pass-through helper, re-export
shim or dual representation of one fact survives in them, and the one standing
structural win in the area is owner-gated (below).

`main` moved since the 2026-11-30 note's baseline (`83a6f11` → `3b87fdd`), with
heavy churn in `agent/runtime/delegation` and `agent/runtime/loop` from the
layer, loop and child-launch sweeps (#15338, #15343, #15344). As the prior notes
predicted, that churn left a fresh handful of residual declarations with no
consumer — the one mechanical question this exhausted theme still answers, asked
by the guardrail "Exports are contracts; default to file-local; a new export
needs a consumer in the same PR." A full scan over every exported named
declaration in the six `packages/*/src` trees, cross-checked repo-wide with
documentation references excluded, found six to make file-local; only the
genuinely cross-module `TS4023` names stay exported (below).

## Landed with this note

**Six residual declarations with no consumer, made file-local.** All are
type-only declarations read only inside their own module; none is re-exported from
any public entry or listed in `config/api-reports/`.

- `ChildRegistration`
  (`packages/harness/src/agent/runtime/delegation/childLaunch.ts`): a `type`
  alias (`Pick<RegisterRunOptions, 'grants' | 'maxCostUsd' | 'seed'>`) read only
  as the parameter type of the same file's `executeSubagentInBand`.
- `MessageTypeSchema` (`packages/harness/src/shared/schemas/log.ts`): a `const`
  read only by the same file's derived `type MessageType = typeof MessageTypeSchema.Type`.
- `ToolUseLogSchema` (`packages/harness/src/shared/schemas/toolCard.ts`): a
  `const` read only inside its own module (the derived `type ToolUseLog` and the
  same file's `ToolCardEndSchema = ToolUseLogSchema.mapFields(...)`).
- `HostRunActionPorts`
  (`packages/texra/src/controllers/session/hostRunActions.ts`): an `interface`
  read only as the `ports` parameter type of the same file's action builder.
- `SubscriptionSignOutResult`
  (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`): an
  `interface` read only inside its own module (the sign-out `onFailure`/`onSuccess`
  results and the function that consumes them).
- `WebviewSession` (`packages/texra/src/ui/progress/sessionTransport.ts`): an
  `interface` read only inside its own module (the `open(...)` return type and the
  local `OpenSession extends WebviewSession`).

The three `texra` unexports are in a bundled, `"private": true` package that
emits no `.d.ts`, so dropping `export` changes nothing a build or another package
sees. The three harness unexports stay inside the harness's emitted declarations:
`ChildRegistration` inlines into `executeSubagentInBand`'s `.d.ts`, and each
schema const emits as a local `declare const` in its own file's `.d.ts` beside the
exported `type X = typeof XSchema.Type` that reads it. `check:api-report` reports
the public entry surface unchanged: none of the three was ever re-exported from an
entry (only the derived `type MessageType` / `type ToolUseLog` are, and their
rendered structure is unchanged).

## Why the two schema consts are NOT a `TS4023` case (correcting an earlier draft)

An earlier draft of this note grouped `MessageTypeSchema` and `ToolUseLogSchema`
with the `TakenFollowUp`/`ToolUseOpening`/`ContextReplace` "confirmed impossible"
cases, claiming a `const` behind an exported `type X = typeof XSchema.Type` cannot
be unexported without `TS4023`. **That was wrong**, caught in review and
disproved: unexporting both and running the full harness declaration build
(`npm run typecheck`, 240 declarations) exits clean, no `TS4023`. The two are
now landed above.

The mechanism: `TS4023` ("cannot be named") fires only for a **cross-module**
reference to a non-exported symbol — an exported declaration in module A naming a
non-exported type from module B. `TakenFollowUp` is exactly that: the exported
`RUN_ROW_READS` in `runRowReads.ts` names `TakenFollowUp` from `runRowsShape.ts`.
`MessageTypeSchema`/`ToolUseLogSchema` are referenced **only inside their own
file**, so declaration emit writes a local `declare const …;` into that file's
`.d.ts` next to the exported type that reads it — no name has to cross a module
boundary. A `const` is not "inlined"; it is emitted locally. A name-based scan
flags both because no in-repo site reads the schema const directly (the derived
type is the live reader), and they are not on any public entry or in
`config/api-reports/`, so they are ordinary dead exports.

## Genuinely cross-module, left exported (not a candidate for an eleventh run)

`TakenFollowUp` (`shared/session/runRowsShape.ts`), `ToolUseOpening`
(`loop/runLoop.ts`) and `ContextReplace` (`runFacts.ts`) must stay exported: each
is named by an exported declaration in a **different** module, the real `TS4023`
trigger (recorded 2026-11-27 and 2026-11-30, and re-confirmed here by the
distinction above). Leave exported.

## The public SDK entry surface is deliberately curated, not dead

Unchanged from 2026-11-30: a minority of names re-exported from the published
entry files have no in-repo consumer outside the harness. **These are not dead.**
They are the public API embedders write against, tracked on purpose in the
api-reports; "no in-repo consumer" is the expected state of an SDK contract. The
two deliberate surface cuts this month (#15244, #15252) curated this set with the
owner's breaking-change latitude. Further trimming of the entry surface is the
open work of
[`../architecture/2026-10-21-harness-general-package-design.md`](../architecture/2026-10-21-harness-general-package-design.md),
an owner-signed public-surface design, not a scheduled-run mechanical delete.

## Open: owner-gated (unchanged from 2026-11-29)

**Unify the opening message's media onto the stored-by-digest render path all
other messages use** (delete `partsForFile`, `mediaInputParts`, `pdfPageParts`,
the `MediaInputParts` interface). Verified `REAL_NET_GAIN` (-3 elements, ~-40
LoC), but it couples two genuine behavior changes that cannot be split into a
behavior-preserving first step — the opening's image sizing would move from the
bound model's protocol limit to min-across-protocols, and its row representation
would move from inline `StoredInputPart`s to the follow-up's `StoredMedia`-on-row
shape. Full write-up in
[2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md)
"Open: owner-gated". Left for a deliberate, owner-signed change.

## Verified dead-ends (recorded so an eleventh run does not re-chase them)

- `runBypasses` (`approvalBypassKind.ts`) hand-spelling its three keys: its
  return type already makes adding a kind a compile error there. Refuted
  2026-11-25; still refuted.
- The run-kind → delivery-family owner (`deliveryFamilyOf`), the three
  shared-media-classifier variants, and the `ScriptDelivery`/store-cleanup
  outcome triads: all refuted 2026-11-25 and 2026-11-29 and in
  `.agents/docs/refuted-candidates.json`. Unchanged.

## Subagent boundaries

Unchanged from the nine prior runs: a run is already the independent-agent unit
(`executeAgent` / `launchProcessChild`), delegation launches children through
`childLaunch.ts`, and a plugin program is a run on a generated script. The
top-level `task` tool (#15311) starts an independent top-level run reusing the
same run-as-agent unit. No new split is proposed; a second orchestration layer
beside the run loop is the shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `3b87fdd`. The six unexports keep every in-file use and touch
  no package the symbol crosses; none was ever re-exported from an entry. No
  persisted, wire or public change: `check:api-report` (in `gate:invariants`)
  reports the exports unchanged.
- `npm run typecheck` passed across all 8 projects with all six symbols
  unexported, including the harness declaration build (240 declarations) — which
  is what confirms `MessageTypeSchema`/`ToolUseLogSchema` carry no `TS4023`
  (they emit as local `declare const`s) and `ChildRegistration` inlines.
- `npm run gate` clean (lint + invariants, docs, typecheck + format, effect
  diagnostics: 8 projects clean).
- `npm run test:changed`: 131 test files, 360 passed / 1 skipped.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
