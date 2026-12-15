# State held between durable events: what the 2026-12-15 audit left open

Date: 2026-12-15
Status: proposed
Origin: the owner's remark that everything named "in-flight" reads as
spaghetti, then a request to cover every analogue. Three read-only sweeps
covered the session core (`packages/harness/src/controllers/session`,
`packages/harness/src/shared/session`), the agent runtime
(`packages/harness/src/agent`, `packages/harness/src/tools`) and the hosts
(`packages/texra/src/controllers`, `packages/cli/src`,
`packages/desktop/src`, `packages/extension/src`).

The subject is every value a process holds in memory between two durable
facts: text a model streams before its response row, a request waiting on a
person, a run a fiber drives, a write on its way to a store. Rows have one
writer and one reader path. These values kept growing second ones.

## What marks a bad one

1. Two writers on two schedules (an append from one fiber, a cleanup from
   another that reads the committed rows).
2. A synchronous callback that writes Effect state: `FiberSet.makeRuntime`,
   `void fork(...)`, `pollUnsafe`, an `*Unsafe` call outside the module that
   owns the value.
3. A copy of another owner's state, kept in step by hand.
4. Events applied into a snapshot that a consumer then diffs back into
   events.
5. A feed whose only job is cleanup, with a failure path of its own.
6. A state machine written as booleans and nullable fields.
7. A `Map` keyed by id with manual `delete`.
8. A hand-written version of an Effect primitive (`ScopedRef`, `FiberMap`,
   `RcMap`, a keyed cache, a sequencer).
9. A comment or a thrown error that admits an ordering the code hopes for.

## Landed in this run

One commit each on `claude/friendly-cerf-fbuny0`.

- **The publisher holds the text its runs stream.** Was: the trace sink
  appended to a `SubscriptionRef` through a `FiberSet` runtime and checked
  with `pollUnsafe` that the append ran; a second feed read the committed
  rows to drop finished text, with a store-read failure shown to the person;
  five files owned parts of it. Now `packages/harness/src/shared/session/liveText.ts`
  is the value and its three rules, and `SessionEvents` extends it in
  `streamText` and drops it in the job that commits the closing row.
- **The publisher holds what this process knows that no row says** (the runs
  held here, the requests waiting): `setLocal`, stated whole by each owner in
  its own step. `TextChunkSource` and `LocalRuntimeSource` are deleted; a
  reader has one wake signal instead of three merged sources.
- **The session store runs its presenter.** `SessionStore.present` replaces
  the `feed()` factory; a read failure reaches one handler.
- **An answered request stops waiting in the step that answers it**
  (`packages/harness/src/agent/runtime/runGrants.ts`). Was: it stayed listed
  until its asker's fiber woke, and `waiting` hid that with
  `Deferred.isDoneUnsafe`.
- **A run's loop no longer tells its own reader it ended.**
  `FollowUps.release`, `SessionInbox.ended` and `finishRun` opened the
  `closed` latch of a reader whose only waiter, the loop, had already
  exited.
- **A `/config` row reads the store again once its write ends**
  (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`). Was: the value shown
  during a write was never dropped on success, and a failure restored a
  value captured before the write.

## Open, read in the code

Each was confirmed by reading the file. None has a test that pins the
order it depends on, which is why none was restructured here.

1. **The run registry is a hand-written concurrency state machine**
   (`packages/harness/src/agent/runtime/runRegistry.ts`, about 970 lines). One
   `entries` map per run id over four kinds (`pending`, `live`, `ending`,
   `busy`), beside the session's fiber map that holds the same fibers.
   Marks 3, 6, 7 and 9: `enter` throws if the forked fiber did not run its
   first step synchronously; `start` yields once after the opening answers
   "so the run goes on to its first wait, its loop's controls attached";
   `leave` runs in `fiber.addObserver`; a `pending` stop stays until a
   launch that may never come. Simpler shape to compare: every operation on
   a run id (launch's first step, a stop's rows, a file operation) takes
   that id's lane (`withPerKeyLane`), which removes `busy`, `ending` and the
   `again` retries; the opening answers its launcher after the loop attached
   its controls, which removes the yield. Needs a design pass and a
   characterization of launch, stop and resume racing before any edit.
2. **A reader's step loop reads the store a second way**
   (`packages/harness/src/controllers/session/sessionInputsLayer.ts`). Its
   `first` flag, `shown` set and gap handling repeat what `events.batches`
   does for the presenter. The order "a row before the text it closes" lives
   in the sampling order of three reads inside one step. One shape: the
   reader is `events.batches` plus the live text sampled after each batch.
3. **`replayTrace` rebuilds stream events from view inputs**
   (`packages/harness/src/controllers/session/runTrace.ts`). Events become
   `TextChunk`s for the view and are turned back into `stream.*` events for
   `Run.events`, with a text copy of its own. Mark 4. It exists because a
   remote session has only view inputs; a local run could read the
   publisher's live text directly.
4. **A script's calls are ordered by a map of `Deferred`s**
   (`scriptDoor`, `packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`).
   `places` is keyed by `seq` and never cleared; `barrier` and `since` are
   reassigned `let`s; `shared` is a keyed cache over a `Context` in a `let`.
   Marks 7 and 8. A call whose predecessor's `seq` never arrives waits until
   the script's scope closes; whether the sandbox can skip a `seq` was not
   checked.
5. **A run's events are buffered in a nullable array while it opens**
   (`packages/harness/src/agent/runtime/executeAgent.ts`, `held`). Mark 6.
6. **Host notices queued before a host attaches can reorder**
   (`packages/harness/src/agent/runtime/HostInteractions.ts`). `attachInteractions`
   sets the host, then replays the queue; an `emit` between the two is
   presented ahead of older queued notices.
7. **`ModelInvoker` carries attempt start times in a `WeakMap` beside the
   attempt** (`packages/harness/src/agent/runtime/ModelInvoker.ts`,
   `attemptStarts`). Small.
8. **`serve.ts` writes `load.working` and nothing reads the value**
   (`packages/texra/src/controllers/server/serve.ts`), found by grep only.

## Open, reported by a sweep and not yet read

Leads. Each needs the file read before anyone acts on it.

- CLI approvals: an optimistic `decided` set kept in two places, and a
  module-level `presentedOrder` set mutated inside a computed value
  (`packages/cli/src/chat/tui/state/approvalQueue.ts`,
  `packages/cli/src/chat/tui/state/subscribeApprovals.ts`,
  `packages/cli/src/chat/tui/forms/TasksForm.tsx`). The harness change above
  removes one reason for it: a local session's list drops an answered
  request at once.
- CLI root launch: a `Deferred` held inside a signal, a stand-in `Deferred`
  for a failed root, and resumed roots found by diffing view snapshots
  (`packages/cli/src/chat/tui/state/sessionRunState.ts`,
  `packages/cli/src/chat/chatSessionController.ts`).
- Attention badges computed by diffing view snapshots
  (`packages/desktop/src/main/desktopAttention.ts`,
  `packages/extension/src/progressView/ProgressViewProvider.ts`), and
  headless child lists the same way
  (`packages/cli/src/runtime/headless/sessionProgressSubscription.ts`). Mark 4.
- Desktop project bindings: a hand-reconciled copy of the registry, a
  hand-written latch and a per-root lane map
  (`packages/desktop/src/main/desktopProjectBindings.ts`,
  `packages/desktop/src/main/desktopWindow.ts`,
  `packages/desktop/src/main/desktopProjects.ts`).
- Hand-built `FiberMap` and `ScopedRef` equivalents
  (`packages/texra/src/controllers/session/SessionBridge.ts`,
  `packages/texra/src/controllers/server/client.ts`), a run's end arriving
  on two channels (`packages/texra/src/controllers/server/serviceSession.ts`),
  and a `pollUnsafe`
  (`packages/texra/src/controllers/session/hostDraftRequests.ts`).
- `packages/harness/src/effect/runHandle.ts`: a `dropWhile` over replayed
  levels.
- `packages/harness/src/tools/ExecutionsTool.ts`: a wait that diffs view
  snapshots and reads the registry inside a view filter.
- `packages/harness/src/agent/trace/TraceEmitter.ts`: `started` and `ended`
  booleans per stream.
- `packages/harness/src/tools/toolAvailability.ts`: a results map repeated
  in a replaying `PubSub`.

## Read and found sound

So the next pass does not reopen them:
`packages/harness/src/shared/session/inFlight.ts` (a run's pending model
call as row data, one owner), the inbox's `sendLanes`, `FollowUpReader`'s
latches, the loop's `hooks.ts` memory, `resend.ts`, `planQuotas.ts`,
`processRun.ts`, `liveTools.ts`, and in the hosts the image paste queue, the
form slot, the session exit controller and the static transcript ring.
