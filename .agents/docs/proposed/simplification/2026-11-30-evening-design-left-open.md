# The largest design problems: what the 2026-11-30 evening sweep left open

Date: 2026-11-30
Status: proposed

## The run program's failures

The run program's error channel was `Error`, so every caller above it
declared `Error` too and none could `catchTag` a run failure. Landed: the
opening and the loop fail with `OpeningError` and `LoopError`
(`packages/harness/src/agent/runtime/loop/runLoop.ts`), the program with
`AgentRunError` beside its preparation's error
(`packages/harness/src/agent/runtime/executeAgent.ts`), and `endRun`,
`rootRun`, the resume path, a native child's launch and wait
(`ChildWaitError`), a follow-up send, the off-row model calls and the run
helpers each with the union of what they raise. What stays `Error`, and
what would change it:

1. **One error type for a launch's three steps.** `Launch<A, E, B, C>`
   (`packages/harness/src/agent/runtime/runRegistry.ts`) gives `open`,
   `run` and `end` one `E`, so `RunRegistry.start` is typed to fail with
   the run's and the end's errors although it only ever fails with the
   opening's (or a `LaunchRefusal`): its launcher is answered once the
   opening commits. A process child's turn is the plugin-facing
   `ProcessTurn.run`, declared `Error` because a plugin's turn fails as it
   will, so `launchProcessChild` and `endProcessChild`
   (`packages/harness/src/agent/runtime/processRun.ts`) still read
   `Error` through that one `E`. Splitting it (an opening error and a run
   error) needs the registry's `leave` to answer the launcher from the
   opening's own cause rather than the fiber's exit, which it reads now so
   that a failed launch finds its id already free; carrying that cause
   from `program` to `leave` without a cast, and keeping a defect before
   the opening a defect, is a change to the registry's launch protocol, so
   it is its own change.
2. **The public ports stay `Error`.** `RunRecords` and `Session.listRuns`
   (`packages/harness/src/effect/sessionReads.ts`, `sessions.ts`), which a
   background service's session also implements; the plugin-facing
   `ChildRunsShape` and the `RunInbox` it hands out
   (`packages/harness/src/agent/runtime/ToolServices.ts`,
   `packages/harness/src/agent/followUp/ToolUseFollowUp.ts`);
   `HostPresentation`, which hosts implement; and `OtherProjects`
   (`packages/harness/src/agent/runtime/delegation/otherProjects.ts`), a
   host port. Their in-harness implementations now fail with tagged
   errors, but the declared type is what an outside implementation or a
   plugin writes against.
3. **`LiveRun.drained` answers an `Error`.** It is the run fiber's exit
   cause rendered (`ensureError(exit.cause)`), defects included, from a
   registry that holds fibers of every launch's type; it is a value a
   caller reads into a message, not an error channel.
