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

## Open

1. **A desktop terminal is `child`, `disposed` and `heldInput` plus a map**
   (`packages/desktop/src/main/desktopPtyHost.ts`). A scoped fiber per
   terminal would replace them; it is a rewrite of the node-pty paths, which
   no suite runs.
2. **The skill list's lane is per process**
   (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`): a
   window and the service can still interleave a read-modify-write. It needs
   a compare-and-set in the harness's `Settings`.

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
