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

## The session surface

What the app tells a GUI host about a session: the surface and host
snapshot records (`packages/texra/src/shared/session/`), the window body
and its snapshot source (`packages/texra/src/controllers/session/`), and
the hosts' non-UI readers (`packages/extension/src/progressView/`,
`packages/desktop/src/main/`). The area has been swept often; no dead
export, no export read only by a test, and no fact computed by both the
surface and the snapshot was left in it.

### Landed

- The host snapshot source derives its project record from the `roots`
  it already takes and reads the tool table from `ToolRegistry`; its
  `project` and `tools` options are gone.
- The extension binds its view's placement verbs beside its reveal
  verbs in `ProgressViewProvider`; `createExtensionHostRequests` lost
  the two options it only wrapped back.
- Three restated shapes derive from their owners: one
  `UserQuestionEntrySchema` for the question panel and the persisted
  request draft, the tool-edit preview verbs from the `toolEdit` host
  command, and the launch's roots as `Pick<WorkspaceRoots, 'storage'>`.
- Four single-caller helpers are inlined: `openDesktopProject`,
  `keepOnFailure`, the window's `exportTranscript` and the surface's
  `retain`.

### Open

1. **The project key rides the snapshot beside the session key.**
   `ProjectDisplaySchema`
   (`packages/texra/src/shared/session/hostSnapshot.ts:39`) carries `key`,
   the session's storage root, which every envelope already names. No
   progress-view component reads it; the desktop rail does
   (`packages/desktop/src/renderer/main.ts:259`,
   `packages/desktop/src/renderer/projectRail.ts:79`) while it holds the key
   from `shell.open`. Main stores the same record again beside the roots
   it is derived from
   (`packages/desktop/src/main/desktopProjects.ts:252`). Dropping `key` from
   the wire is a webview message change and touches the renderer; it is
   worth doing together with item 6 of
   `2026-12-06-responsibility-audit-left-open.md` (a renamed project's
   name has two owners), which decides where the name lives.
2. **The host-initiated surface actions are declared twice.** The
   `SurfaceAction` union
   (`packages/texra/src/shared/session/surface.ts:475`, `selectOnArrival`)
   and the wire's `HostSurfaceActionSchema`
   (`packages/texra/src/shared/session/sessionFrames.ts:127`) both spell
   `select`, `selectOnArrival`, `selectNew`, `draft` and `launch`, in
   different shapes for `draft`; the renderer's root maps one onto the
   other. Deriving the union's host cases from the schema moves code in
   `packages/texra/src/ui/progress/sessionSurfaces.ts`, outside this
   sweep.
3. **The setup launch model is read twice.** The snapshot source works
   out the launch model and keeps only whether one exists
   (`packages/texra/src/controllers/session/hostSnapshotSource.ts:359`);
   Run Setup reads it again
   (`packages/texra/src/controllers/onboarding/setupLaunch.ts:75`). Both
   sit in credential code, which this sweep left alone.
4. **A launch request carries file lists it drops.** `host.request`'s
   `launch` sends the whole `LaunchSurfaceSchema`
   (`packages/texra/src/shared/session/hostRequest.ts:130`), and the launch
   overwrites its input and context files with empty lists
   (`packages/texra/src/controllers/session/surfaceLaunch.ts:38`): the form
   shows them only while open on a proposal. Narrowing the request is a
   wire change and needs the proposal path read first.

### Checked and left

- **A damaged store moved aside at open**
  (`packages/texra/src/controllers/session/openProjectSession.ts:146`):
  `2026-12-03-evening-design-left-open.md` says it needs a decision.
- **The desktop's no-op `runs` verbs**
  (`packages/desktop/src/main/desktopHostRequests.ts:107`): making the
  member optional trades two no-ops for two fallbacks at the call sites;
  no element goes.
- **The window title set before its follower starts**
  (`packages/desktop/src/main/desktopWindow.ts:223`): the follower installs
  later, after the settings surface; dropping the early set changes when
  the title appears.
- **The plain `Error` throws in `approvalDecisionDelivery`**
  (`packages/texra/src/shared/session/surfaceDecision.ts:150`): they are
  defects in a pure function whose surfaces offer neither case, not a
  failure channel.
- **`setupNotices` and `opensProjects`** on the snapshot source: each is
  computed once, from whether the host's table has the verb.
- **`DesktopProjectFacts.display`**: three main-process readers use its
  name; with item 1 open, removing it now would be undone when the name
  moves to main's records.
