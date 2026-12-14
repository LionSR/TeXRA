# Mechanisms Codex and opencode do not have, left open on 2026-12-14

Date: 2026-12-14
Status: proposed
Origin: a find-simplification run measured against the owner's rule of
2026-12-14, "no design more complex than opencode/Codex", and "we cannot
maintain something that is excessively complicated". Four read-only surveys
covered stored row kinds and tables, model access and retries, the run
lifecycle and resume, and the published API surface. The plan this
continues is the "Session storage compared" note: step 1 is #15527, and
step 2 is #15534.

## Landed in this run

- The process-wide retry gate (`ModelRetryGate`: route cooling, recovery
  probes, route keys over a hashed bearer) is gone. Each model call waits
  out the provider's `retryAfterMs`, else a jittered backoff from one second
  doubled per failure of that call (`agent/runtime/resend.ts`), as Codex
  does. llm's failure `scope`, which only the gate read, and the dead
  `partialText` field go with it.
- The declined-routes plumbing, which nothing writes once the retry request
  is gone, and the bind's config override, whose one passer was the retry's
  rebind, are deleted. A run's binding records its backend only.
- A follow-up's text is no longer stored a fourth time (the append's
  `input.instruction` and its blob, read only by a fork that copied it).

## Open: the owner decides

Each item removes something neither peer has, and each changes what a user
sees after a crash or a restart. Sizes count `packages/*/src` lines only.

### 1. Owned-child reattachment (about −250 lines)

An awaited `agent`, `program`, `self` or background-script call finds the
child an earlier attempt launched (`callChildRunId`,
`packages/harness/src/agent/runtime/runOwnership.ts`; `earlierChild` and
`recoverAgentChild`, `packages/harness/src/tools/agent/agentChild.ts`), and
reads its end or resumes it in-band (`resumeOwnedChild`,
`agent/runtime/childLaunch.ts`). Any other resume of an owned child is
redirected to its parent (`owningCall`, `resumeOwner`, `resumeRun.ts`).

Without it, a crash while an awaited subagent runs settles the parent's
call as outcome unknown. The child stays listed and can be continued with a
message, and a host Resume on a child resumes the child. Codex has no
reattachment, and opencode marks the task part errored. It should land with
item 5, or `closeLeftoverRun` would start resuming formerly owned children
as background ones.

### 2. Script replay from the top (about −165 lines). Reverses a ruling.

A `script` call is `replay: 'safe'`: on resume the guest runs again and
finished calls are handed back in commit order, with a divergence check
(`ScriptDiverged`), a delivery handshake in the sandbox and a determinism
prelude (`determinism.js`). The owner called journal replay "our edge" on
2026-10-01. Without it, a crash mid-script settles the call as outcome
unknown, a stopped background script can only run again, and scripts may use
`Date.now()` and `Math.random()` freely. Neither peer has scripts.

### 3. Re-running read-only tools after a crash (about −85 lines)

`replay: 'safe'` on read, grep, glob, fetch, search, resources and context,
and on MCP tools hinted read-only (`replayable`,
`agent/runtime/run/tools.ts`; the `mayHaveRun` branch of `resumedAttempt`,
`shared/session/inFlight.ts`). Without it every started, unfinished call
settles as outcome unknown and the model asks again, as in Codex (aborted)
and opencode (errored). The whole mechanism goes only with items 1 and 2,
which mark the other four tools safe.

### 4. Overdue wakes started at project open (about −17 to −90 lines)

`wakePendingNotes` (`agent/followUp/ToolUseFollowUp.ts`) starts a model
turn by itself when a project opens with a wake note overdue, and the
session keeps wake timers for runs no fiber drives (`waitForWakeNotes`, the
registry's `wakeTimer`). The minimal cut (about −17) drops only the
start-at-open; a live conversation's reader still sleeps until its next due
note. Neither peer runs anything by itself at open.

### 5. Resuming leftover children on a parent's resume (about −28 lines)

`closeLeftoverRun` (`agent/runtime/leftoverChildren.ts`) resumes each child
a dead process left without an end. Without it the child is ended with the
existing "outcome is unknown" notice, which reaches the parent, and it can
still be continued with a message.

### 6. Recorded hook outcomes and pinned hooks (about −80 lines)

`hook.outcome` rows make a recorded hook point never run again across a
restart, and `tools.offered.hooks` pins the hooks so a changed or removed
PreToolUse hook denies the call (`agent/runtime/loop/hooks.ts`). Neither
peer records hook results. Without them, hooks run again after a restart at
a point whose effect had not committed.

## Open: next steps of the storage plan

- **Stream markers and `response.finalized`** (about −55 lines, four fewer
  rows per attempt): the transcript's thinking and answer rows and the final
  answer can be read from the committed `response` row in the display read
  (`controllers/session/databaseLayer.ts#shown`), as tool cards and usage
  rows already are. The start, chunk and end stay live-only. This is the rest
  of step 2.
- **Debug log rows**: send debug-level entries to the process log and keep
  them out of the session store, as Codex and opencode do.
- **Step 3**, approval requests in memory, and **step 4**, no record copying
  another, as the storage note plans them.
- **`process.exit` folded into `run.end`** (about −15 lines): `RunEndSchema`
  already has `exit`, and the row is written in the end's batch.
- **`run.report` derived** (about −20 lines) from `run.end`, `run.config` and
  the activation, where `childDelivery` already builds the same text.

## Checked and refused in this run

- **Request-context blobs for foreground requests only.** The blobs are
  stored once per digest, so the saving is about one small blob per request,
  and they feed the test-time check that rebuilds every sent request from the
  rows (`recordedRequest.ts#checkRecordedRequest`).
- **The durable follow-up queue.** Its rows are the message record, as
  opencode stores a prompt before the loop takes it; an in-memory queue would
  still need the feed and the controls.
- **`run_usage`, `listing_entry`, `current_value`, `event_blob`.** Each has
  a peer equivalent (Codex's token totals, opencode's session summary and
  key-value state) or stores less than inline copies would.
