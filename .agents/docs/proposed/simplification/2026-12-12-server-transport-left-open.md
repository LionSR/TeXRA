# Server transport audit: what the 2026-12-12 run left open

Date: 2026-12-12
Status: proposed
Origin: a scheduled audit of the host-neutral service/transport layer under
`packages/texra/src/controllers/server/` (the bridge between the
desktop/web hosts and the shared session core; about 4005 lines over ten
files, two commits in the prior 45 days, so less-audited than the rest of
the tree). One read-only scout, five seam mappers, open ideation and an
adversarial net-gain verify pass. Checked against the code, the open PRs and
the other notes in this directory.

The PR that adds this note lands the one verified cut: the host-edge and
service error kinds nothing branches on, the last open items of section 3 of
[the storage-errors note](2026-11-03-storage-errors-and-stop-paths.md).
`WindowCallFailed` folded into `HostCallFailed` (the one host-edge error),
and `TaskRecordsFailed` into `TaskFailed` (the one service-answer error; a
wire change, so `PROTOCOL.digest` moves). See that note for the full
accounting, including the two kept and the one refused.

The audit found the rest of the seam healthy: `rpcOverMessages.ts` is the
one deep module over a whole-message rpc endpoint; `readsOf` and
`remoteSessionView` are the single owners of frame reassembly and the
harness-view adapter; `windowHandlers`/`capabilitiesOf`/`WindowRpcs` are the
one owner of host-call logic, and the service and in-process attach paths
differ only by the transport primitive each must use. No declarative table
opportunity exists (the reconnect/termination policies carry distinct,
context-determined side effects and must not become a data column).

## Open

### 1. A window's listing may stop updating after a service restart

The window reads the service's session feed (`task.watch`) over the same
`ServiceLink` twice, with two different reconnect mechanisms:

- the listing/view (`serviceSession.ts`, the `remoteSessionView` reader):
  reads `link.client.get` once per interest change, and tries to reconnect
  with a `forkScoped` loop that calls `window.set([])` on each new client;
- the run-transcript watch (`serviceSession.ts`, `watch`): a
  `link.client.changes` `switchMap` carrying a cursor `Ref` across
  reconnects, self-contained and correct.

The listing's reconnect poke looks ineffective. `window.set([])` writes the
same empty interest it already holds, and `TranscriptSubscriptions.write`
(`packages/harness/src/shared/session/sessionViewService.ts`) returns
`Option.none()` for unchanged interest ("Unchanged interest does not restart
the underlying read"), so the `remoteSessionView` reader is never
re-invoked and its `task.watch` is not re-established against the new
service. After a service restart (an upgrade retiring the old service, or a
crash-and-relaunch), the window's listing would then stop updating while the
run-transcript watch keeps working.

This is a behavior change to confirm and fix, not a free refactor:

- **Confirm it live.** The static read says the poke is a no-op, but the
  `remoteSessionView`/`RemoteSessionView` interaction is subtle; it needs a
  desktop (or web) run that restarts the service under an open window and
  watches whether the task listing resumes. This run could not exercise that
  path.
- **Decide the intended behavior.** If the listing should refresh on
  reconnect, the fix is to fold both readers onto one file-local
  `linkedWatch(set, cursor, debug)` helper driven by `link.client.changes`
  (as `watch` already is) and delete the poke loop — about −30 lines and one
  fewer reconnect mechanism. That changes *when* the listing refreshes, so it
  wants its own commit and the restart check above.

### 2. Inlining `isRpcClientError` is a type regression, not a cleanup

`isRpcClientError` (`serviceSession.ts`) is a one-use `Predicate.isTagged`
guard inside `callService`'s `mapError`. Replacing it with
`Effect.catchTag('RpcClientError', …)`, as `sessionTransport.ts` does, does
not typecheck here: `callService` is generic over its error `E`, so
`catchTag` cannot narrow the union and the handler's argument types as
`RpcClientError | { _tag: unknown }` (TS2339 on `.message`). The guard is
load-bearing for the generic signature; keep it.
