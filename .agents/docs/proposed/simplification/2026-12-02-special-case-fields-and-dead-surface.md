# Special-case event fields, and the dead host `dispose` re-checked

Date: 2026-12-02
Status: proposed (the special-case-as-data finding landed in the PR that adds
this note; the `dispose` finding is re-verified open, with its real blocker
named)

Origin: the scheduled audit for the largest ad hoc or messy areas. Two
read-only scans over `packages/harness/src` and `packages/texra/src`: one for
the "special case written as data" problem (a field constant or derivable
across its producers), one re-verifying the behavior-preserving leftovers the
2026-12-01 layers and evening notes recorded. The harness core is audited to
near-exhaustion; what follows is what this run found, what it landed, and why
the rest waits.

## The finding, and what landed

**Context-management events carry three single-constant fields.** Each is a
lone constant at its one producer, duplicating the enclosing log `messageType`:

- `action: 'max_tokens_reduced'` on `ContextManagementDataSchema`
  (`shared/schemas/contextManagement.ts`), never read by anyone. Pure dead.
- `details: 'tooluse'` on the same struct, read only to render a
  "Details: tooluse" transcript line.
- `activity: 'context_compaction'` on `CompactionActivityDataSchema`, the
  constant its one producer (`agent/trace/traceLogs.ts`) writes; the projection
  (`shared/runs/compactionActivityProjection.ts`) reads
  `state`/`operationId`/`freed`/`replaced`, never `activity`.

**What this run tried, and why it pulled back to a display-only change.** The
first pass removed all three fields and their producers. But these fields live
inside a `log` row's `data` (persisted and in `trace.json`), and `action`/
`activity` are _required_, so removing them narrows the payload shape. Codex
flagged that this needs a `log` row-version bump; bumping `ROW_KINDS.log`,
however, makes `EARLIER_RUNS` (`rowCodec.ts`) read every existing run (all have
log rows below the new version) as `DatabaseRowEarlier` — every in-flight
session goes read-only on upgrade. Not bumping instead breaks the downgrade
direction (the released build rejects the narrowed rows). Neither is worth it
for removing three constants.

On review (`#15346`), the resolution is the **smaller, zero-risk change**: keep
the v3 `log` payload exactly as `main` writes it — the schema fields and both
emitters stay — and remove only what a person sees. The transcript projection
no longer renders the constant "Details: tooluse" line, and `StatItem['key']`
and `ITEM_ICONS` drop the now-unused `details` key. The persisted payload is
byte-identical to `main`, so existing runs stay resumable and both builds read
the same logs; no row version changes. The one visible change is the dropped
"Details" line on the max-tokens-reduced card.

**Still open (schema-level, needs the format call the run would not make):**
the three constant fields remain in the payload — `action`/`activity` dead,
`details` now written but no longer read. Removing them is the "special case
written as data" cut, but it is a persisted-`log`-format change gated on the
bump-vs-downgrade tradeoff above; take it with a `log` version bump (and accept
the one-time read-only of existing sessions) when the format is deliberately
broken, e.g. alongside the next unavoidable row-version change. ~15 other
single-literal event fields were checked and disqualified as real union
discriminators or genuinely branched (`autoApproveAll`, `credentials`,
`endTurn`, `missingApiKey`, `reason`, `task`, `offeredTools.sent`, and the many
persisted `kind`/`type`/`source` discriminators).

## Open: `HostInteractions.dispose` has no production caller

Landed 2026-12-03: the member and its three calls are gone, `SessionHost`
extends `HostInteractions`, and the one suite that attached a host with real
cleanup (`TuiApprovalRetry.vitest.ts`) closes it itself.

Re-verified against `main`. `session.attach` takes a `SessionHost`
(`Omit<HostInteractions, 'dispose'>`) and attaches `overlay(host)`
(`effect/requestAnswerer.ts`), which copies only `emit` and
`approvalPromptsUnavailable` — never `dispose`. So the three `dispose?.()`
calls in `agent/runtime/HostInteractions.ts` (the `Interactions.make`
finalizer, and `attachInteractions`'s notices-Done branch and release) are
no-ops on every production path. The terminal chat disposes its own raw TUI
host through its own finalizer (`chat/chatSessionController.ts`), not through
the attachment, so even the TUI loses nothing.

The 2026-12-01 layers note left this "because the TUI declaration is outside
this part's charter." That is not the real blocker. The blocker is the test
support: the direct `attachInteractions` callers are four suites
(`TuiApprovalRetry.vitest.ts`, `support/testKernel.ts` `isolatedTestSession`,
`support/storeFaults.ts`, and `HumanPromptProgressEvents.vitest.ts`). The first
three attach hosts that carry a `dispose` doing real cleanup —
`createTuiHostInteractions`'s `dispose: attached.close` (closes the
pending-request follower and the own-key switches) and the trace recorder's
`dispose: () => trace.close()` (`support/sessionTestUtils.ts`) — while the
fourth attaches a recording host with no `dispose` (`createRecordingHost`,
`agent/progressTestUtils.ts`), so it is unaffected. Removing the attach-release
`dispose` call means every suite that attaches a disposable host must close it
itself, and the trace recorder is used widely. So the cut is behavior-preserving in production
but a broad change to the test support's lifetime handling — it needs a pass
over those helpers (make each attach register its own dispose finalizer, as
production already does) and a full `npm test`, not a scoped sweep. Deferred
from the unattended run for that reason.

Proposed, when taken: delete the member and its three calls; `SessionHost
extends HostInteractions`; `TuiHostInteractions` declares its own `dispose`;
and each of the three test helpers that attaches a disposable host registers a
finalizer that disposes it, mirroring `chatSessionController`.

## Why the run is small

The behavior-preserving surface of the harness core is near-exhausted: the
daily sweeps through 2026-12-01 have consumed the duplicated-fact, forwarding,
natives and layer-misplacement themes, and two fresh scans this run found no
new duplicated-body helper and only the three special-case fields above. The
substantial remaining debt in the open notes is decision-gated and was not
taken unattended:

- The `event_sequence.kind` column that only ever holds `run`
  (`2026-12-01-evening-design-left-open.md`, session storage §1): a DDL change
  that needs a `PROJECT_SCHEMA` stamp bump, which abandons every store written
  by `main` today. Needs the owner's call before 1.0 freezes the format.
- The run-loop retry/cause items (`consume`/`tryAttempt` normalization, the
  compaction-after-overflow binding) touch retry and route-cooling behavior
  on causes no producer makes today but nothing proves impossible.
- The model-facing wording items (a background receipt's `Approval:`, the
  program tool's `describe`, Claude Code's tool names in the shared
  transcript) change what a model reads back and need a wording decision.
