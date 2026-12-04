# The largest design problems: what the 2026-12-04 evening sweep left open

Date: 2026-12-04
Status: proposed

## The background service

The service and its client (`packages/texra/src/controllers/server/`), what
the hosts use of it, and the harness surface it mirrors (`Session` and
`LocalSession` in `packages/harness/src/effect/sessions.ts`). The protocol
is already one `RpcGroup` that both processes decode, the client is
`RpcClient` over the socket, and retries, streams and lifetimes are
`Schedule`, `Stream` and `Scope`; the problems left are a second path
beside an existing one, which the files this run could not touch
(`openGuiWindow.ts`, `sessionLayer.ts`, the terminal UI) keep in place.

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

Open:

1. **A local window reaches its own host through a serialized RPC
   loop.** `HostWindows.localLink`
   (`packages/texra/src/controllers/server/hostWindows.ts:365`) builds a
   `ServiceLink<WindowClient>` that is never away, so that
   `attachWindowHost` can serve `WindowRpcs` over `serveOverMessages`
   (`packages/texra/src/controllers/server/windowHost.ts:208`, `:224`)
   while the window table calls it through `callOverMessages` and an
   `RpcClient` (`hostWindows.ts:326`). Both ends use
   `Schema.toCodecJson`, so in an extension or desktop process every
   diagnostics read, criticism, PDF open and notice of a local session is
   encoded and decoded twice inside one process. Proposed: a local
   attachment registers its `Window` with a no-serialization client over
   the window's handlers (`RpcServer.makeNoSerialization` and
   `RpcClient.makeNoSerialization`, as `effect/rpc`'s `RpcTest.makeClient`
   pairs them), and `WindowClient`, `localLink` and the `Client` type
   parameter of `ServiceLink`, `linkOver` and `attachWindowHost` go.
   Held back: `GuiSession.link` (`openGuiWindow.ts:111`) is typed
   `ServiceLink<WindowClient>` and that file was another worker's today.
2. **The service keeps its own registry of open sessions.** `serve.ts:179`
   keeps a map of the sessions it opened, by storage root, served as
   `ServiceProjects.opened` for `runningTasks`, beside `Sessions.list`,
   which holds the same set. Built and dropped this run:
   `Sessions.list` waits for an entry still opening, up to the close
   budget (`listSessions`,
   `packages/harness/src/controllers/session/sessionLayer.ts:196`,
   `SESSION_CLOSE_DEADLINE_MS`, 5 s), so the hello would wait on a
   project's open and could pass the client's `HELLO_TIMEOUT`
   (`client.ts:198`, 10 s) and read as `unanswered`. Proposed: a read of
   the open sessions on `Sessions` that skips entries still opening, then
   the map, its `acquireRelease` and `opened` go.
3. **The terminal attaches to a task beside the session, not through
   it.** `watchTask` (`serviceSession.ts:607`) builds a second remote
   view over a raw client next to the window's `serviceSession` view
   (`serviceSession.ts:315`), and `texra tasks send`/`stop` and the
   chat's `/tasks` (`packages/cli/src/chat/tui/state/attachedTask.ts:66`)
   send `requestOnService` on that raw client. A `Session` for the task's
   project would make them one path; it needs that project's roots in the
   CLI and changes the terminal UI.
4. **Where a project's session lives is decided twice.**
   `openProjectSession` says it decides this "once for every host"
   (`packages/texra/src/controllers/session/openProjectSession.ts:2`),
   but the CLI's platform decides it again
   (`packages/cli/src/runtime/platform/initPlatform.ts:182`, `:211`:
   `serviceProjectState` when linked, `serviceSession` or the local
   open). The CLI holds an already-opened config provider where
   `openProjectRoots` opens its own, which is what keeps them apart.
5. **A project open fails with a plain `Error`.** `openProjectRoots`
   fails with `DatabaseOpenFailed | Error` (the config store open), so
   `ServiceProjects.open`, the service's project map (`serve.ts:266`) and
   the handlers' `over` (`service.ts`) carry `Error`, and a handler words
   every open failure from `.message` alone. The fix is a tagged error at
   the config store open, outside this area.

Checked and left:

- **`service.hello`'s `protocol` field** is never read by the handler
  (`service.ts:252`), but the hello's shape is the one every build keeps
  (`packages/texra/test/schemas/protocolStability.vitest.ts`); dropping
  it would make an older service read a newer client's hello as
  unreadable.
- **`ServiceLoad.working`** is read by nobody: it changes the load so the
  drain's check (`serve.ts:435`) runs again when a run stops working.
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
