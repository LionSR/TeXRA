# Agent SDK readiness: what the 2026-11-29 audit landed, and what it left

Date: 2026-11-29
Status: proposed (one behavior-preserving consolidation landed with this note;
the one structural win left in the area is owner-gated, recorded so the theme
is not re-mined)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`
subdirs), the model handler (`ModelInvoker`, `modelAccess/ModelAccess`,
`run/modelCall`, `ModelRetryGate`, `helperModel`), the logger (`logger/`,
`agent/trace/`) and the public host surface (the `@texra-ai/worldline` entry
files and the `LocalSession`/`Sessions` in `effect/`) — looking for wrapper
layers, pass-through indirection, redundant interfaces, single-caller helpers
that only forward, re-export shims, dual representations of one fact, and for
logical units that could run as independent agents. A 21-agent `debt-audit`
sweep over twelve seams, read against `main` at `1477ad3`, continuing the seven
prior agent-SDK-readiness notes
([2026-11-20](2026-11-20-agent-sdk-readiness-audit.md),
[2026-11-21](2026-11-21-agent-sdk-readiness-shallow-indirection.md),
[2026-11-23](2026-11-23-agent-sdk-readiness-left-open.md),
[2026-11-24](2026-11-24-agent-sdk-readiness-left-open.md),
[2026-11-25](2026-11-25-agent-sdk-readiness-left-open.md),
[2026-11-27](2026-11-27-declarations-with-no-consumer.md),
[2026-11-28](2026-11-28-agent-sdk-readiness-left-open.md)).

## Headline

The SDK surface stays well-aligned, for the eighth run running. Every seam the
sweep mapped — the two model-call loops, the `modelAccess` subdir, the run loop,
delegation, the run registry and lifecycle, child and script runs, turn
accounting, history-query/follow-ups, the logger and trace, host interactions
and requests, the `effect/` SDK, and the public entry files — came back a
verified negative for load-bearing debt. The two model-call loops are
legitimately distinct (`ModelInvoker.invoke` is a row-driven, durable,
person-interacting loop; `callModel` is an off-rows `Effect.retry` with no row
writes), each retry/pricing/reporting fact they share already has one owner
consumed by both. `ModelAccess` is a real two-method service, not a facade.
The logger is a single-owner sink (`writeLogEntry`) with no shallow forwarding,
and `helperModel`/`helperModelName` are two distinct deep functions, not a
pass-through pair. No deletion candidate in those seams removes a named symbol
without adding an equal-or-greater one.

## Landed with this note

**One owner for the model-availability verdict.** `isModelOptionAvailable`
(`shared/schemas/modelAvailability.ts`) is the canonical reading of "can this
model option run now" (`MODEL_AVAILABILITY_STATUS[availability].available`),
consumed by ~13 sites across the CLI and the app. Two harness sites bypassed it
and hand-indexed the raw table instead:

- `availableModelNames` (`delegation/delegationAvailability.ts`), the models a
  delegation can launch, read `MODEL_AVAILABILITY_STATUS[availability].available`
  directly;
- `modelsNow` (`tools/ResourcesTool.ts`), the models the `resources` tool
  reports, read `!MODEL_AVAILABILITY_STATUS[option.availability].available`.

Both now call `isModelOptionAvailable(option)`, and the `MODEL_AVAILABILITY_STATUS`
import leaves both files. Behavior-identical (the predicate's body _is_ that
index), so the raw table now has two readers: its owner module and
`ModelSelectionList.ts`, which spreads the whole status object and legitimately
needs more than the boolean. The `=== 'unknown-model'` clause at
`ResourcesTool.ts:126` is **kept**: it is a load-bearing type-narrowing guard,
not a redundant availability check — the `ModelVerdict` union's `unknown-model`
branch lacks the `source`/`published` fields the success branch reads, and
`isModelOptionAvailable` returns a plain `boolean`, so it does not narrow the
union. (This corrects the shortlist candidate, which proposed deleting that
clause as redundant; doing so breaks typecheck.)

## Open: owner-gated (a behavior change needing your eye)

**Unify the opening message's media onto the stored-by-digest render path all
other messages use.** This is the one structural win the sweep found in the
area, verified `REAL_NET_GAIN` (-3 elements, ~-40 LoC), but it cannot land in a
scheduled run: it is a behavior change that reverses a documented owner
decision, and it is a row-representation change, not a swap.

- **What it removes.** The opening message is the lone holdout running its own
  inline media capability ladder: `mediaInputParts` → `partsForFile`
  (`run/mediaInput.ts`), called only from `runLoop.ts`'s opening. Every
  follow-up and tool result already renders stored-by-digest bytes through
  `storedMediaPart`. Routing the opening through the existing `attachedMedia`
  capture plus one shared `storedMediaParts` render builder would delete
  `partsForFile`, `mediaInputParts`, `pdfPageParts` (folded into
  `storedPdfPages`) and the `MediaInputParts` interface.
- **Why the blob-storage risk is not real.** The opening's media is _already_
  stored by digest: `appendRow` (`loop/rows.ts`) runs the opening content
  through `addressedMessages` (`providerMessages.ts`), which replaces each
  base64 part with its `blobAddress` digest and commits the blobs in the same
  `RunHistoryDraft`. So there is no "inline → by-digest" format change and no
  `RunHistoryInconsistent` atomicity risk; the shortlist candidate overstated
  both. `forkRun` already replays the opening via `addressedMessages`.
- **Why it still needs your eye.** Two genuine changes remain, and they are
  coupled, so the deletion cannot be separated into a behavior-preserving first
  step:
  1. **Image sizing.** `mediaInputParts` sizes the opening's images to the bound
     model's own protocol limit (`IMAGE_LIMITS[protocol].maxDimension`);
     `attachedMedia` sizes min-across-protocols, because stored bytes may reach
     any later binding. Moving the opening onto `attachedMedia` changes its
     stored image size, reversing the deliberate per-path decision recorded in
     [2026-11-19-layer-audit-left-open.md](2026-11-19-layer-audit-left-open.md)
     (lines 54-57). It is arguably a correctness fix — the opening is already
     replayable to other bindings via `forkRun`, so sizing it to one binding and
     storing it for all is a latent inconsistency — but it is your call.
  2. **Row representation.** The opening stores media as `StoredInputPart`s in
     the row's `content` (digest-addressed inline parts, classified per the
     opening's bound model), while follow-ups store `StoredMedia` on the row and
     render `storedMediaPart`s at send time per the then-bound model. Unifying
     the opening onto the follow-up representation is the deeper half of the
     change and wants a deliberate read of the row schema and the render path,
     not a scheduled land.

  Shipped the right way, this is the deletion as its own commit with the
  image-sizing change flagged under "Needs your eye" so it can be dropped.

## Verified dead-ends (recorded so a ninth run does not re-chase them)

- **Run-kind → delivery-family owner (`deliveryFamilyOf`).** Verdict
  `NET_LOSS`. The proposed owner can only be called at `leftoverChildren`
  (`FAMILY_OF`), the sole site holding a `RunIdentity`; `childDelivery` decides
  family from `backgroundScriptOf(config)` and `bashDelivery` emits
  `background` unconditionally, neither keyed on identity. Implemented honestly
  the helper is an exported single-caller extraction (banned), so it is +1
  element, not the claimed -3-site fact collapse. This remains the existing open
  finding in
  [2026-11-26-layer-audit-left-open.md](2026-11-26-layer-audit-left-open.md)
  section 1, tied to held PRs #15229/#15230; the `childDelivery` success body
  (`:61`) and error-recovery wrapper (`:143`) re-derive `backgroundScriptOf`
  in two separate functions with no shared local, so even the scope-cut local
  dedup is not a clean win.
- **The three "shared media classifier" variants** (`acceptedMedia` /
  `acceptedMediaKind`) are already refuted as `MEDIA-one-capability-classifier`
  (`refuted-candidates.json`, ruled 2026-11-19): the readers do different I/O
  and all stay, so a shared classifier is one export _more_. The media win
  above deletes `partsForFile` rather than adding a classifier beside it, which
  is why it is distinct from that refutation.

## Subagent boundaries

Unchanged from the seven prior runs: a run is already the independent-agent
unit (`executeAgent` / `launchProcessChild`), delegation launches children
through `childLaunch.ts`, and a plugin program is a run on a generated script.
No new split is proposed; a second orchestration layer beside the run loop is
the shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `1477ad3`. The `isModelOptionAvailable` swap is
  behavior-identical (the predicate's body is the table index), touches no
  persisted, wire or public-surface shape, and keeps the load-bearing
  `unknown-model` type-narrowing guard in `ResourcesTool`.
- `npm run gate` passed (lint and invariants, docs, typecheck + format across 8
  projects with the harness declaration build, Effect diagnostics clean).
- `npm run test:changed`: 151 files, 431 passed, 1 skipped.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
