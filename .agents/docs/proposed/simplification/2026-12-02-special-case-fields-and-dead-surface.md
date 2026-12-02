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

## Landed with this note

**Context-management events state only what varies.** Three event fields were
a single constant at their one producer, each duplicating the enclosing log
`messageType`:

- `action: 'max_tokens_reduced'` on `ContextManagementDataSchema`
  (`shared/schemas/contextManagement.ts`), never read by anyone — the renderer
  reads the token fields and nothing branches on `action`. Pure dead.
- `details: 'tooluse'` on the same struct (evening note item 3), read only to
  render a "Details: tooluse" transcript line.
- `activity: 'context_compaction'` on `CompactionActivityDataSchema`, the
  constant its one producer (`agent/trace/traceLogs.ts`) writes; the projection
  (`shared/runs/compactionActivityProjection.ts`) reads
  `state`/`operationId`/`freed`/`replaced`, never `activity`.

All three live inside a `log` row's `data` (persisted and in `trace.json`), but
a `Schema.Struct` drops undeclared keys on decode, so rows written by `main`
today still read and no row version changes. The one visible change is the
dropped "Details" line on the max-tokens-reduced card. This is the whole
"special-case field" theme on the event schemas: ~15 other candidates were
checked and disqualified (real union discriminators, or genuinely branched —
`autoApproveAll`, `credentials`, `endTurn`, `missingApiKey`, `reason`, `task`,
`offeredTools.sent`, and the many persisted `kind`/`type`/`source`
discriminators).

## Open: `HostInteractions.dispose` has no production caller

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
support: the direct `attachInteractions` callers are three suites
(`TuiApprovalRetry.vitest.ts`, `support/testKernel.ts` `isolatedTestSession`,
`support/storeFaults.ts`), and the hosts they attach carry a `dispose` that
does real cleanup — `createTuiHostInteractions`'s `dispose: attached.close`
(closes the pending-request follower and the own-key switches) and the trace
recorder's `dispose: () => trace.close()`
(`support/sessionTestUtils.ts`). Removing the attach-release `dispose` call
means every suite that attaches such a host must close it itself, and the
trace recorder is used widely. So the cut is behavior-preserving in production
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
