# The largest design problems: what the 2026-12-01 evening sweep left open

Date: 2026-12-01
Status: proposed

## The run loop and the model call

The part over `packages/harness/src/agent/runtime/loop/`, `run/`,
`ModelInvoker.ts` and `FollowUps.ts`. The problem it looked for is a loop
fact with two owners: a value passed beside the context that serves it, a
decision made in the fold and made again by the loop, two writers of one
resource that commit it in two orders. Landed:

- Compaction reads the run's id, trace, invoker and setting slots from the
  run's context and takes only the cell and the request's binding;
  `CompactionInput`, the loop's `compaction` bag, the `Summary` hand-off
  record and the one-caller `summarize`, `land` and `thresholdTokens` are
  gone (`run/compaction.ts`).
- Whether a delivery ends the turn has one owner, `deliveryEndsTurn`
  (`packages/harness/src/shared/session/inFlight.ts`), read by the fold
  (which now folds a script run's delivery to `results.final` too) and by
  the dispatch; the loop reads the position alone and its `turnEnded` is
  gone.
- `modelSwitchPort`, a one-caller factory, is written at the loop's
  `attachControls` call.
- A retry's rebind commits its `run.config` inside the bind, as a model
  switch does, so both writers of a run's binding put it into force only
  once its row has (`ModelInvoker.ts`).

Open, in the order worth taking:

1. **A compaction after an overflow measures the binding the turn started
   on.** The loop reads `bound` once per round
   (`packages/harness/src/agent/runtime/loop/runLoop.ts:541`) and hands it to
   `compactAfterOverflow` after the invocation (`:598`), but a person's
   retry inside that invocation may have rebound the run
   (`packages/harness/src/agent/runtime/ModelInvoker.ts:766`), and a
   personal-key retry drops the route's window overlay. The summary call
   itself goes out on the binding in force (`ModelInvoker.call` reads
   `run.model`), so its output limit and the threshold are computed from one
   binding and sent on another. Proposed: the compaction reads `run.model`
   itself and takes only the cell. It changes the output limit of a summary
   made after a personal-key retry that then overflowed, so it is a
   behavior change to take on its own.
2. **`consume` normalizes a failed stream's cause, and `tryAttempt` does it
   again.** `consume` reads its stream's exit with `readCause` and re-raises
   each kind (`ModelInvoker.ts:285`, `:289`), and `tryAttempt` reads the
   attempt's exit the same way (`:699`). The only part of the first that the
   second does not do is filling a `ModelError`'s `partialText` and closing
   the trace streams, which an `Effect.mapError` and an `Effect.onError`
   do. Left because the gate (`packages/harness/src/agent/runtime/ModelRetryGate.ts`, `recordExit`) squashes
   the attempt's raw cause between the two: a cause holding both a storage
   refusal and a scoped `ModelError` would cool the route after the change
   and not before. No producer makes that cause today, but nothing proves
   it cannot.
3. **The context-management event's `details` is the constant
   `'tooluse'`.** Its one producer writes it (`ModelInvoker.ts:412`), the
   schema declares it (`packages/harness/src/shared/schemas/contextManagement.ts:17`)
   and the transcript shows it as "Details: tooluse"
   (`packages/harness/src/shared/transcript/projectTranscriptRow.ts:295`).
   A column constant across its one producer is a special case written as
   data. Deleting the field, the producer's value and the row item removes
   a line from the card on every host, so it is a visible change.
4. **A `run.config` is built from a binding five times.** The opening twice
   (`runLoop.ts:373`, `:455`), the model switch
   (`packages/harness/src/agent/runtime/loop/modelSwitch.ts:77`) and the
   rebind (`ModelInvoker.ts:543`) each spell the bound model's id, backend
   and declined routes; the fork spells its source's
   (`packages/harness/src/agent/runtime/forkRun.ts:243`). `configRow` taking
   the binding (`modelId`, `backend`, `declinedRoutes`) would state it once.
   Left because the fork is a child run, which another part of this sweep
   owns.
5. **The opening's two fresh paths end alike.** A fork's opening
   (`runLoop.ts:368`) and a conversation's or script's (`:459`) each build
   their rows as what leads, then the `run.config` and `turn.ready`, then
   enter the run, report it started and answer the commit. One tail over
   `lead` and `handed` removes the copy; the fork's branch then runs inside
   the opening's interruptible preparation, which it skips now.

Checked and left:

- **`ToolPolicy`**, a one-field bag on the plugin surface, and the
  `priceTurnUsage` / `reportUsage` pair: recorded and left in
  `.agents/docs/proposed/simplification/2026-11-23-agent-sdk-readiness-left-open.md`
  and `.agents/docs/proposed/simplification/2026-11-29-data-shapes-left-open.md`; nothing has changed since. The
  pair is also pinned by `packages/harness/test/agent/runtime/run/pricing.vitest.ts`,
  and a turn prices its usage before its `response` row and reports it
  after, so one function would move the report ahead of the row.
- **`AttemptFailure.unsent` beside `recordFailure`'s `observed`**: two
  facts, not one. An unsent attempt is offered no retry; a failed
  observation is offered one but never resent unasked.
- **`ConsumeOptions.position`** (`packages/harness/src/agent/runtime/FollowUps.ts:93`)
  has one caller that passes `false` (`runLoop.ts:552`), but the batch does
  not carry the point it was read at, so the caller is the one that knows.
- **The `attemptStarts` map in `ModelInvoker`**: a send time on the row is
  refused (`RUN-attempt-start-on-the-row`).
- **`Dispatch.run` and `Dispatch.session` in `loop/toolUseDispatch.ts`**:
  the script door's calls run on a `FiberMap` runtime typed over
  `AgentRunServices` (`toolUseDispatch.ts:670`), which does not name
  `AgentRun`, so the record is what carries the run there.
- **A waiting child that failed returns before the one-shot check**
  (`runLoop.ts:621`): it looks like the `stopAfterCycle` return below it,
  but on a resumed child it skips writing `waiting` again, so it is not
  redundant.
- **`guardedToolCall`'s default hooks and body start** are used only by
  suites; the loop passes both. Removing them moves the defaults into four
  suites.
