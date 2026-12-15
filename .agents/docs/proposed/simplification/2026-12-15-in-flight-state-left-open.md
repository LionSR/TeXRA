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

- **The publisher holds everything a reader is handed, behind one signal.**
  Was: the trace sink appended streamed text to a `SubscriptionRef` through a
  `FiberSet` runtime and checked with `pollUnsafe` that the append ran; a
  second feed read the committed rows to drop finished text, with a
  store-read failure shown to the person; the local facts were written from
  synchronous callbacks through `void fork(...)`; committed rows reached a
  reader through a queue of batches per subscriber, and the tail and the
  view reader each had their own code for the batches that queue dropped.
  Now `SessionEvents` holds the live text
  (`packages/harness/src/shared/session/liveText.ts`), the local facts and
  the rows of its newest commits as plain state written in its own turns. A
  reader takes all three in one synchronous step (`liveText`, `local`,
  `since`), so they agree, and reads from the store only the commits the
  publisher no longer keeps. `TextChunkSource`, `LocalRuntimeSource` and
  `subscribe` are deleted.
- **Every reader hears each change.** The first version of that signal was a
  one-slot `PubSub` written with `publishUnsafe`, which refuses a value
  while any subscriber has not taken the one before: with one reader
  stalled, the others stopped hearing. It is a latch that opens at the next
  change and is replaced, taken by a reader before it reads. `Queue.offerUnsafe`
  on a sliding queue does slide; a grep found no other `publishUnsafe` on a
  bounded `PubSub`.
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
- **A notice raised while a host attaches waits for its replay**
  (`packages/harness/src/agent/runtime/HostInteractions.ts`). Was: the host
  was set, then the queued notices replayed, and a notice raised between the
  two was shown ahead of older ones.
- **A `/config` row reads the store again once its write ends**
  (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`). Was: the value shown
  during a write was never dropped on success, and a failure restored a
  value captured before the write.
- **A tool edit's card survives `/clear`, in the view's order**
  (`packages/cli/src/chat/tui/state/approvalQueue.ts`). Was: the staged
  previews were chat state that `/clear` emptied while their follower, which
  stages a listed request once, lived on; and the modal's order was a
  module-level set written inside a computed value.
- **A CLI root launch is on its way or ended with a code**
  (`packages/cli/src/chat/tui/state/sessionRunState.ts`). Was: a `Deferred`
  beside an optional exit code, read with `Deferred.isDoneUnsafe`.

- **The desktop badge is a function of the open projects' views**
  (`packages/desktop/src/main/desktopAttention.ts`). Was: a count per
  project kept in a map and corrected by hand when the list changed, with
  followers of closed projects ignored instead of stopped. Now the badge is
  the sum of each open view's `attentionOf`, and one announcer per project
  lives in a `FiberMap`. Checked against the old module with Electron
  mocked; not run in the app.
- **The extension's badge and the desktop's menu hold no last value**
  (`packages/extension/src/progressView/ProgressViewProvider.ts`,
  `packages/desktop/src/main/desktopWindow.ts`): each follows its source
  through `Stream.changes`.

## Open

1. **The run registry's two ordering assumptions**
   (`packages/harness/src/agent/runtime/runRegistry.ts`). Read in full: it
   is one explicit state per run id (`pending`, `live`, `ending`, `busy`)
   deciding launch against stop against file operation, each transition
   documented, and no simpler shape was found that keeps "a second launch is
   refused, a file operation is waited for". Two things remain.
   `start` yields once after the opening answers "so the run goes on to its
   first wait, its loop's controls attached": nothing guarantees one yield
   is enough, and the full suite passes without it, so no test says what
   depends on it. Fixing it means the run saying when its controls exist
   (the launch answers then), or a control request that waits for them.
   `enter` throws if the forked fiber did not run its first step inside the
   fork; that one is loud, not a hope. A `pending` stop of an id no launch
   ever brings stays until the session closes.
2. **Edges read by comparing two view levels.** A host that wants "this
   happened" (a root resumed by the session, a turn finished, a child
   joined) keeps the level before and compares. That is the same shape as a
   reader's cursor and is sound while one function owns each rule
   (`attentionOf`). Two are still a host's own:
   `observeResumedRoots` (`packages/cli/src/chat/chatSessionController.ts`)
   and the headless child list
   (`packages/cli/src/runtime/headless/sessionProgressSubscription.ts`),
   whose `run.children` record is defined over a fact no row states. From
   reading only: with no live root, `observeResumedRoots` appears to adopt a
   program run that `/resume all` started as the chat's root. Not checked.
3. **CLI approvals keep `decided` per surface**
   (`packages/cli/src/chat/tui/state/approvalQueue.ts`,
   `packages/cli/src/chat/tui/forms/TasksForm.tsx`). A decision leaves on a
   forked fiber and a service chat has a round trip, so a second key press
   needs it; `.agents/docs/refuted-candidates.json` records the same. Left.

4. **The desktop's project bindings match by storage root**
   (`packages/desktop/src/main/desktopProjectBindings.ts`). `sync` has one
   writer and awaits each release, so it stays. From reading only, not
   reproduced: it matches a binding by `key` and reads the list as it is
   when it runs, so a close and reopen of one folder that both land during
   one `sync` would keep the binding to the disposed session. The renderer
   names a project by the same key, so the fix is handling each registry
   state in order end to end.
5. **Replacing an attached session port waits and rechecks**
   (`packages/texra/src/controllers/session/SessionBridge.ts`): a map by
   placement with manual delete, a `released` latch and a retry loop, because
   a port's identity is the placement string its replacement reuses. An
   identity per attachment would remove all three; the waiting design is a
   recorded ruling
   (`.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md`),
   so it is the owner's to overturn.
6. **A service window's run end arrives on two transports**
   (`packages/texra/src/controllers/server/serviceSession.ts`, `endOf`,
   `answeredAt`): the RPC answer and the watch stream, joined in one place
   to fill the `log` port `replayTrace` takes. Removing it changes that
   port.
7. **A desktop terminal is `child`, `disposed` and `heldInput` plus a map**
   (`packages/desktop/src/main/desktopPtyHost.ts`). A scoped fiber per
   terminal would replace them; it is a rewrite of the node-pty paths, which
   no suite runs.
8. **The skill list's lane is per process**
   (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`): a
   window and the service can still interleave a read-modify-write. It needs
   a compare-and-set in the harness's `Settings`.
9. **Tried and withdrawn: the window's project surface as a `ScopedRef`**
   (`packages/desktop/src/main/desktopProjectSurface.ts`). `ScopedRef.set`
   acquires the next value before it releases the last and keeps the last
   readable while it closes, so a settings message during a switch would
   reach the surface being torn down; the three variables there clear it
   first.

## Read and found sound

So the next pass does not reopen them.

- `replayTrace` (`packages/harness/src/controllers/session/runTrace.ts`)
  turns view inputs back into `stream.*` events. It is the one
  implementation of `Run.events` for a local session and for a window of the
  background service, which has only view inputs; its text map is the
  reader's own position in each stream. A local-only shortcut would be a
  second path.
- `scriptDoor` (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`)
  places a script's calls by their `seq` with a map of `Deferred`s. The
  calls are forked in report order, but each runs steps of its own before it
  takes its place; ordering by the number the guest gave is the explicit
  rule, and dropping the map would trade it for a scheduling order.
- The opening's event buffer in
  `packages/harness/src/agent/runtime/executeAgent.ts` (`held`): two states,
  one function, one writer.
- `attemptStarts` in `packages/harness/src/agent/runtime/ModelInvoker.ts`:
  a `WeakMap` in one closure, keyed by the attempt.
- `activationView` in `packages/harness/src/effect/runHandle.ts` and the
  wait in `packages/harness/src/tools/ExecutionsTool.ts` wait for a view
  level by its cursor or against the level they started from.
- `packages/harness/src/agent/trace/TraceEmitter.ts`: two booleans in one
  stream handle's closure.
- `packages/harness/src/tools/toolAvailability.ts`: its one-slot `PubSub` is
  written with `PubSub.publish`, which slides.
- `packages/harness/src/shared/session/inFlight.ts` (a run's pending model
  call as row data, one owner), the inbox's `sendLanes`, `FollowUpReader`'s
  latches, the loop's `hooks.ts` memory, `resend.ts`, `planQuotas.ts`,
  `processRun.ts`, `liveTools.ts`, and in the hosts the image paste queue,
  the form slot, the session exit controller, the static transcript ring,
  the CLI's `shownHeld` wait and its model connection latch.
- `load.working` in `packages/texra/src/controllers/server/serve.ts`: its
  value is never read, but its change is what wakes the drain to read the
  registries again.
- `heldUntilWired` in `packages/desktop/src/main/desktopWindow.ts` (written
  only from Electron's synchronous callbacks, for one startup phase), the
  `withPerKeyLane` maps (`packages/desktop/src/main/desktopProjects.ts`,
  `packages/texra/src/controllers/settingsView/stateSettingWrite.ts`), the
  reconnect slot in `packages/texra/src/controllers/server/client.ts` (the
  old connection must close before the next is reached, the opposite of
  `ScopedRef`), and the `pollUnsafe` in
  `packages/texra/src/controllers/session/hostDraftRequests.ts` (the owner
  reading the fiber it just forked, to detect a fork on a closed scope).
