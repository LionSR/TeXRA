# The largest design problems: what the 2026-12-04 evening sweep left open

Date: 2026-12-04
Status: proposed

## The background service

The service and its client (`packages/texra/src/controllers/server/`), what
the hosts use of it, and the harness surface it mirrors (`Session` and
`LocalSession` in `packages/harness/src/effect/sessions.ts`). The protocol
is already one `RpcGroup` that both processes decode, the client is
`RpcClient` over the socket, and retries, streams and lifetimes are
`Schedule`, `Stream` and `Scope`; the problems found are a second path
beside an existing one.

Landed:

- `task.request` declares only the errors the service raises (the
  runtime's `RequestError` and `Internal`); `Invalid`, which only a
  webview's own transport raises, left the wire, and the client's branch
  for it went. This changes a wire shape: the protocol digest moves.
- `findTask` and its result union are gone: `texra tasks`' `taskNamed`
  resolves an id or prefix itself.
- `task.resume` reads `apiKeys` from the service's start case
  (`ServiceStartSchema`), named once in `protocol.ts`, instead of writing
  a third copy of the start's record schema; the digest is unchanged.
- The socket-path limit's and the notice table's doc comments sit on
  their own declarations, and `cliService.ts` names a module path that
  exists.
- The service's project map takes its `lookup` directly: the
  `mapError(ensureError)` around it returned its `Error` unchanged.
- A window of a session its own process opened calls its host as values.
  `HostWindows.localLink` wrapped the process as a link that never went
  away, so a local window's host calls were JSON-encoded and decoded
  through `serveOverMessages`, `callOverMessages` and an `RpcClient` inside
  one process; `HostWindows.attachLocal` now lists the window with
  `effect/rpc`'s client over its handlers with no transport
  (`RpcTest.makeClient`). `localLink`, `WindowClient` and the `Client` type
  parameter of `ServiceLink`, `Linked`, `linkOver`, `linkedClient` and
  `attachWindowHost` are gone; `GuiSession` carries `attachHost` and
  `where: { service: link } | { local }`.
- The service counts its tasks over `Sessions.list`, and its own map of
  the sessions it opened (`ServiceProjects.opened`) is gone. `Sessions.list`
  now reads the session map's built entries (`builtSessions`,
  `packages/harness/src/controllers/session/sessionLayer.ts`) and waits on
  no session still opening, so a project's open cannot hold the hello
  past the client's deadline; `closeAll` and `projects` keep
  `listSessions`, which waits.
- A session view names no session key: `SessionView.key` was read only by
  the updater rebuilding its own empty view, and with it the key
  parameters of `emptySessionView`, `makeSessionViewUpdater`,
  `RemoteSessionView.layer` (now a layer, not a function) and the app's
  `remoteSessionView` went, as did the view graphs' read of
  `SessionWorkspace`. This changes the public `RemoteSessionView.layer`
  and `SessionViewSchema`, and the service's `session.view` answer (the
  protocol digest moves).

Open:

1. **The terminal attaches to a task beside the session, not through
   it.** `watchTask` (`packages/texra/src/controllers/server/serviceSession.ts:605`)
   builds a second remote view over a raw client next to the window's
   `serviceSession` view (`serviceSession.ts:313`), and the commands
   `texra tasks send` and `stop` and the chat's `/tasks`
   (`packages/cli/src/chat/tui/state/attachedTask.ts:66`) send
   `requestOnService` on that raw client. A `Session` for the task's
   project would make them one path; it needs that project's roots in the
   CLI and changes the terminal UI.
2. **Where a project's session lives is decided twice.**
   `openProjectSession` says it decides this "once for every host"
   (`packages/texra/src/controllers/session/openProjectSession.ts:2`),
   but the CLI's platform decides it again
   (`packages/cli/src/runtime/platform/initPlatform.ts:182`, `:211`:
   `serviceProjectState` when linked, `serviceSession` or the local
   open). The CLI holds an already-opened config provider where
   `openProjectRoots` opens its own, which is what keeps them apart.
3. **A project open fails with a plain `Error`.** `openProjectRoots`
   fails with `DatabaseOpenFailed | Error` (the config store open), so
   `ServiceProjects.open`, the service's project map (`serve.ts:260`) and
   the handlers' `over` (`service.ts`) carry `Error`, and a handler words
   every open failure from `.message` alone. The fix is a tagged error at
   the config store open, outside this area.

Checked and left:

- **`service.hello`'s `protocol` field** is never read by the handler
  (`service.ts:251`), but the hello's shape is the one every build keeps
  (`packages/texra/test/schemas/protocolStability.vitest.ts`); dropping
  it would make an older service read a newer client's hello as
  unreadable.
- **`ServiceLoad.working`** is read by nobody: it changes the load so the
  drain's check (`serve.ts:429`) runs again when a run stops working.
  Removing it would leave a drain waiting; it is a trigger, not a fact.
- **The session channel's `BridgeErrorSchema`**
  (`packages/texra/src/shared/session/sessionFrames.ts:175`, `:180`) also
  names `Invalid`, which only the webview transport constructs, locally
  (`packages/texra/src/ui/progress/sessionTransport.ts:122`). Narrowing
  that wire is the same change as the one landed for `task.request`, but
  its client is UI code.
- **Three `'service'` log channels** (`serve.ts`, `discovery.ts`,
  `hostWindows.ts`). The window table also runs in the extension and the
  desktop processes, so one constant would claim a fact the three do not
  share.
- **The three `RUN_RECORDS` casts** (`protocol.ts`, `service.ts`,
  `serviceSession.ts`): one procedure per member is built over a computed
  tag, which `Rpc.make` types `string`; the casts are where that is said.
- **`ensureService`'s `retirement` argument** forks it into a first link
  and a reconnect. Each half reads facts the other does not (a retire, a
  drain's progress), and the reconnect path is pinned by
  `src/test-kernel/controllers/ServiceLinkRestart.vitest.ts`.

## The session view and requests

The part over the session view's projection
(`packages/harness/src/shared/session/sessionViewUpdate.ts`, `sessionView.ts`),
the session's requests
(`packages/harness/src/controllers/session/SessionRequests.ts`,
`deletionCleanup.ts`, `packages/harness/src/agent/runtime/requests.ts`), the
run registry (`packages/harness/src/agent/runtime/runRegistry.ts`) and the
SDK's readers of the view (`packages/harness/src/effect/sessionReads.ts`,
`runHandle.ts`), read on `main` at `13fd0f4`, after the session-composition
sweep (#15377). The problem it looked for is a session fact handed around
by hand, or derived twice. The UI and the background service
(`packages/texra/src/controllers/server/`) were another worker's tonight
and were left alone, so the largest finding is recorded here.

Landed:

- A session's requests read its log and view from the context they run
  on (`SessionRequestsShape.request` already requires `SessionServices`).
  `SessionRequestsInit.sessionLog` and `.view`, the two lines of
  `sessionOwners.ts` that passed them, the seven `deps.` reads and the
  `{ log, view }` bag `deleteAcceptedRun` took are gone; `nounOf` is the
  one read of what a refusal names the run by. Item 1 of the 2026-12-03
  note's "Session composition".

Open, in the order worth taking:

1. **The session key is threaded into every view graph only to be copied
   onto a field nothing reads.** `SessionView.key`
   (`packages/harness/src/shared/session/sessionView.ts:340`) has one
   reader, the updater rebuilding its own empty view on a verbosity change
   (`sessionViewUpdate.ts:115`); a type check with the field removed fails
   nowhere else in the root, test-kernel, CLI, desktop or trace-viewer
   projects (one suite literal names it,
   `packages/texra/test/controllers/session/SessionFramer.vitest.ts:24`).
   To fill it, `makeSessionViewUpdater(key)` and `emptySessionView(key)`
   take the key, `SessionViewService.layer` reads `SessionWorkspace` for
   nothing else (`sessionViewService.ts:124`, `:127`),
   `RemoteSessionView.layer(storage)` provides one for it (`:221`), the
   view access reads `SessionWorkspace` for its cold read's updater alone
   (`:249`, `:276`), and the app's `remoteSessionView(key, ...)`
   (`packages/texra/src/shared/session/webviewSessionLayer.ts:19`) passes
   it through from three callers. The service's `session.view` RPC carries
   it (`packages/texra/src/controllers/server/protocol.ts:309`), and no
   client reads it. Proposed: the field, `SessionKeySchema`, the key
   parameters of the updater, the empty view, `RemoteSessionView.layer`
   and `remoteSessionView`, and the view graphs' reads of
   `SessionWorkspace` go, with about ten fixture arguments. Needs the
   background service (`serviceSession.ts:315`, `:623`), the progress
   view's transport (`packages/texra/src/ui/progress/sessionTransport.ts:249`)
   and the public `RemoteSessionView.layer` signature (API report).
2. **A gated request replays its run's whole history to read one list.**
   `requireRunAction` and `pendingOf` each rebuild the view from the log
   for the run named (`SessionRequests.ts:154`, `:210`), transcript
   included, to read `actions` or `requests`; a decision with a grant does
   both, two cold replays for one request. `Session.deleteRuns('all')`
   (`packages/harness/src/effect/sessionReads.ts:131`) reads the listing
   once and then sends one `run.delete` per run, each replaying the whole
   listing again: N+1 listing replays for N runs. Proposed: one cold read
   per request (and one for a whole `deleteRuns`), carried to the gate and
   the handler. Not taken: whether a listing-only read (`read([])`) gives
   the same `actions` as `read([runId])` is unproven (both apply the
   newest `run.position` per `at`, but the turn a listing read leaves was
   not checked), and carrying the read changes the handlers' signatures.

Checked and left:

- **The view's derived run facts against other readers.** `RunView.actions`
  (`runActions`, applied once at `sessionViewUpdate.ts:483`) is checked
  again at request time by the session (`requireRunAction`, for delete,
  compact, rename and grant) and by the hosts (`requireAction`,
  `packages/texra/src/controllers/session/hostRunActions.ts:93`, for
  resume, Run again and fork): two gates over disjoint actions, both
  reading the one rule. `runStatusWord`, `runStatusKey` and the execution
  formatters read the view's `holder`, `outcome` and `position`; none
  derives them again. Where a lifecycle row leaves a run has one owner,
  `standingAfter`, read by the view and the transcript alike.
- **Registry against view for "driven here".** The registry owns it
  (`SessionRunRegistry.get`); the view's `holder` is derived from the
  `runsHere` set the registry publishes, and the requests ask the
  registry. One owner.
- **The tool-call count and `isFinalRow`.** `finishedToolCalls`
  (`sessionViewUpdate.ts:540`) and `isFinalRow`'s tool case
  (`packages/harness/src/shared/transcript/transcriptRow.ts:266`) both name
  the completed and failed statuses, but `isFinalRow` is also true for a
  row with a result order or a host-made row, so one cannot read the
  other without a proof that a tool row with a result order is always
  terminal.
- **`requireRun` and `emptyRollup`**, exported from `sessionView.ts` for
  the updater alone: moving them is a move for tidiness
  (`TRANSCRIPT-pure-reads-out-of-view-update`).
- **`decideApproval`** (`requests.ts:111`), exported for
  `packages/harness/test/agent/ApprovalPolicy.vitest.ts` alone: the suite
  tests the policy table through it.
- **`SessionRequestsInit.services` and `.plugins`**: process services and
  the listed table captured at open; a request's caller (a host's runtime)
  need not hold them, so they cannot come from the caller's context.
- **`ActivationViewSource`** (`runHandle.ts:29`) restates the
  `current`/`changes`/`subscribe` subset of the view access and of
  `RemoteSessionView`; it is public (`host.ts`), and the background
  service builds one from a remote view.
