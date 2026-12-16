# Hand-written mechanisms in the session layers: open items

Date: 2026-11-10
Status: proposed
Origin: a review on 2026-11-10 of the harness's session store and run-data
layers (the SQLite store, the publish and read channels, the row reducers,
the run loop's call and input paths) for hand-written versions of what
Effect v4 or SQLite provides and for facts decided twice. Its candidates
landed; this note keeps the one finding that waits on a decision and the
candidates that were checked and declined. The review's text is in git
history.

## Open

1. **`texra history delete` answers before the run is collected.** The
   delete request answers once `run.removed` is committed and handed to the
   collector: `removed` in
   `packages/harness/src/controllers/session/deletionCleanup.ts` only offers
   the marker to a queue, and the collection (the run's rows and its
   directory) runs on a fiber in the session's scope. The CLI closes the
   session after it answers, which interrupts that fiber; a marker not yet
   collected waits for the `pending` pass at the next open. So when the
   command returns, the run's rows and directory may still be there. Measured
   in #14896 on a new store (`texra run` of a child-starting agent, then
   `texra history delete`): 1 of 16 runs left uncollected on one commit, 2 of
   12 on the next. Decision: either a clean close first finishes the
   collections already handed to it, or the delete waits for its own
   collection before it answers.

## Checked and left

- **`reach` as a native wait of `SubscriptionRef`**
  (`packages/harness/src/controllers/session/sessionStore.ts`): v4 has no
  "wait until the value satisfies" function; `Stream.filter` with
  `Stream.runHead` is the native form, and it fails when the source ends
  instead of hanging.
- **One subscription for the view read's wake and its batches**
  (`packages/harness/src/controllers/session/sessionInputsLayer.ts`): the
  wake goes through a dropping buffer that merges wake-ups, which would lose
  data; reading text first and then taking batches without suspending is why
  rows are ordered before text chunks.
- **The script calls' `FiberMap.makeRuntime` removed**
  (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`): it carries
  `AgentRunServices` so a script's call needs no dependencies; without it
  the whole captured context would be forwarded, which the repo rules forbid.
- **The inbox's observers as a `PubSub`**
  (`packages/harness/src/agent/followUp/Inbox.ts`): the consumer is a
  synchronous callback whose order a plugin relies on, and a `PubSub` drops
  events not yet taken when it closes.
- **`Session.records` taken apart, callers reading the log's facts**
  (`packages/harness/src/effect/sessionReads.ts`): it is the public
  `records(runId)` interface; each reader takes one field, and removing them
  writes that read at twenty-odd sites.
