# The largest design problems: what the 2026-12-06 evening sweep left open

Date: 2026-12-06
Status: proposed

## A run's lifetime

The part over how a run is launched, driven, stopped, resumed and ended
in the harness: the run registry
(`packages/harness/src/agent/runtime/runRegistry.ts`), the model call and
its retries (`ModelInvoker.ts`, `run/modelCall.ts`), the run program
(`executeAgent.ts`, `AgentRunLifecycle.ts`), the opening in
`loop/runLoop.ts`, the launches (`rootLaunch.ts`, `resumeRun.ts`) and the
SDK's handle (`packages/harness/src/effect/runHandle.ts`,
`sessionPrograms.ts`). The problem looked for is a run fact with two
owners. Landed:

- `RunRegistry.start` answers the opening alone, not `{ opened, fiber }`;
  `Launch` lost its fourth type parameter. No production caller read the
  fiber; the test helpers let go of a run through the registry.
- A failed root's `run.end` is its one record of the failure: `endRun` no
  longer raises it again as the fiber's exit after the end committed, and
  `AgentRunError` lost the member that named it.
- `resumeOwner` is the one follower of a resume to the parent that owns
  the run: `Session.resume` calls it with the host's options, and its own
  recursion and `redirectedFrom` parameter are gone.
- `enterRun` builds the run's whole `RunLaunch`; `buildAgentLaunchContext`
  is gone.
- The opening has one tail for a fork, a script and a conversation; the
  mutable `openingSystem` is gone (item 5 of the 2026-12-01 note).
- The invoker's flag-forked `endedAs` is gone; a resume catches `RunLive`
  by its tag.

Open, in the order worth taking:

1. **A launch's error type still names the run's and the end's errors.**
   `Launch<A, E, B>` gives `open`, `run` and `end` one `E`
   (`packages/harness/src/agent/runtime/runRegistry.ts:198`, `:206`), so
   `start` (`:501`) is typed to fail with what only the fiber can fail
   with. With the fiber gone from the answer, nothing outside the registry
   reads the run's or the end's error any more, so the split (an opening
   error for `open`, the fiber's own for `run` and `end`) is now a change
   to the registry alone: `leave` answers the launcher from the fiber's
   exit, and would read the opening's cause from `program` instead. Item 1
   of the 2026-11-30 note's "The run program's failures"; its process-child
   half (`processRun.ts` reading `Error` through the one `E`) goes with it.
2. **A failed root's model failure is classified through a wrapper and
   logged twice.** `endRun` wraps the loop's report failure in an
   `AgentError` (`packages/harness/src/agent/runtime/AgentRunLifecycle.ts:172`)
   only to classify it back (`:185`); the loop's report carries only a
   `model` failure (`packages/harness/src/agent/runtime/loop/runLoop.ts:721`),
   for which the round trip is the identity. The same failure is logged
   by the invoker when no retry follows
   (`packages/harness/src/agent/runtime/ModelInvoker.ts:585`) and again by
   `endRun`'s `logSdkError` (`AgentRunLifecycle.ts:210`). Proposed: the
   run's error is the report's failure as it stands, and only a thrown
   failure is classified and logged at the end. Left because it removes a
   log line a person may read.
3. **A person's answer to a run nobody drives is held in memory.** Still as
   item 1 of `2026-12-02-evening-design-left-open.md`
   (`runRegistry.ts:268`, `:275`, `:283`; `loop/runLoop.ts:207`); it needs
   the decision that note names.

Checked and left:

- **The registry's `'open' | 'closing' | 'disposed'`**: refused on
  2026-12-03 (a suite pins the disposal wording); nothing changed.
- **`RunRegistryInit`'s callbacks** (`runRegistry.ts:91`): `inSession`,
  `fork`, `background`, `wakeTimer` and `endWakeTimer` are closures over
  the session's captured context and its three fiber collections
  (`packages/harness/src/controllers/session/sessionOwners.ts:244-254`),
  and the registry provides itself around three of them (`provided`,
  `runRegistry.ts:288`). Handing the registry the context and the
  collections, forking with `Effect.runForkWith` and `FiberMap.setUnsafe`,
  trades five closures for four fields and rewrites the test registry's
  helpers: no fewer elements.
- **`withLaunchKeys` around each of `open`, `run` and `end`**
  (`executeAgent.ts`): moving it into the registry's program would also
  apply a launch's keys to a process child's turn, which reads none today.
- **The `released` stop reason**: every `RunStopReason` is read (`user` by
  `scriptRun.ts` and `FollowUpReader.ts`, `cap` by `spendCap.ts`), so none
  is a message.
- **`ModelCall.retries` and `.debug`** (`run/modelCall.ts`): two callers
  that pass different values (the session description asks for no
  automatic retry; a run's trace against the Effect logger).
- **`consume` and `tryAttempt` both reading a failed cause**, the
  `priceTurnUsage` / `reportUsage` pair and the `attemptStarts` map: as the
  2026-12-01 note and `RUN-attempt-start-on-the-row` left them.
- **`resumeRun`'s `ownedBy` answer to `resumeLeftoverChildren`**
  (`leftoverChildren.ts`): read as done, since the caller already returned
  for a child an open call owns; following it would resume the parent that
  is resuming.
- **`ToolUseOpening`** (`loop/runLoop.ts`) has no importer, but it types
  two exported functions, so the declaration build needs it exported.
