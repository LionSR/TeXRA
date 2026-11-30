# The largest design problems: what the 2026-11-29 evening sweep left open

Date: 2026-11-29
Status: proposed
Origin: the scheduled evening sweep on `main` at `2a955881f7`. Each part
lands what it can and records here what needs a design decision or more
room than one run.

## Today's merges

The part over the day's large merges (#15302, #15311, #15312, #15313)
checked what each added against the owners that already existed. It landed
five changes: a task in another project starts through the service's own
task start, the services of a TeXRA process are one named union, the spend
cap is one schema and the task tool's model field the child field, the
provider steps name the manifest's fields, and an unserved project task is
refused with the harness port's default. What it found and did not land:

1. **An enabled-model write reloads the host snapshot twice.**
   `openHostSnapshotSource` (`packages/texra/src/controllers/session/hostSnapshotSource.ts`)
   follows the store's change feed for the model selection and reasoning
   levels (`modelPickerChanges`, added by #15312) and still follows the
   `modelAccessChanged` app signal, which `setModelEnabled`'s caller in
   `settingsViewBody.ts` and `setReasoningLevel` (`packages/harness/src/model/reasoningLevel.ts`)
   emit after the same writes. The feed reports writes of this process too
   (`AppStateStore.changes`), so each such write runs `loadModels` from
   both followers. The signal cannot simply go: a store with no change feed
   emits only on subscription, the terminal chat follows the signal
   (`packages/cli/src/chat/tui/modelConnection.ts`), and the signal also
   announces writes the feed does not watch (a model-access preference, a
   sign-in). The decision is which channel owns "the enabled models
   changed": the feed for the keys it watches, with the signal kept for the
   rest, or the signal alone with the feed only for other processes.

2. **"This run already has a title" is read twice.** `runAgent`
   (`packages/harness/src/agent/runtime/executeAgent.ts`) scans a fresh
   registration's rows for a `run.description` (the title a `task` call
   gives, #15311) to skip the generated label, and
   `generateSessionDescription` (`sessionDescription.ts`) reads the run's
   facts for a title, but only on a resume (`resumed`). One check, the facts
   read for every run, deletes the row scan and the `resumed` parameter; it
   adds one store read to every fresh labelled root, which is why it did
   not land without a decision.

3. **`texra config edit` restates the headless-flag refusal.**
   `onHeadlessFlags` (`packages/cli/src/commands/_helpers/cliCommand.ts`,
   #15313) takes `'reject'` or a scripting form; `config edit` passes a
   function that throws its own `CliUsageError`, because the `'reject'`
   message names only the leaf command (`texra edit`). Giving
   `selectCliCommand` the command's full path would let `config edit` pass
   `'reject'` and delete the throwing function.

## GUI hosts

The part over the two GUI hosts' non-webview code (`packages/extension/src`,
`packages/desktop/src/main`) asked what each host decides that the shared
window body (`openGuiWindow.ts`) should decide once. It landed: the tool-edit
controller takes the window's own notices and one focus port (both hosts
forked a notice around a `Dialogs.notify` that already returns at once, and
read the window's focus a second time for it); the window's project display
derived from its roots; the host snapshot's first read started by the source
itself, not by each host; the desktop's `DesktopAgentRunHost` carrier record
deleted; and the desktop's choiceless notice box written once. What it found
and did not land:

1. **A file a run asks to open is built over the process runtime twice.**
   Both hosts' `openFile` verb wraps its build in
   `withProcessServices(runtime, ...)`, because the session forks the notice
   on a fiber without the file services. `openGuiWindow` could provide them
   once (`Context.pick` of `FileSystem`, `Path` and `ChildProcessSpawner`
   from its own context), and the desktop's project bindings and request
   table would stop carrying the runtime. Left because the runtime's context
   also decides the `ProjectEnvironment` a LaTeX build's commands see: the
   extension's runtime is built over its folder, the desktop's over none, so
   on the desktop a local session's build would start seeing the project's
   `.env` (the window body's `env`, which its requests already use). That is
   arguably the fix, but it changes what a build runs with. Owner's call.
2. **Two spellings of "open a folder and show it" on the desktop.** The
   welcome page's `projects.show` (`desktopHostRequests.ts`) opens and then
   activates, rewriting the remembered selection even when the project is
   already shown; `createProjectNavigation`'s `open` skips the activation
   then. One verb would do; it changes when the selection record is written.
3. **The extension logs its host verbs' failures; the desktop does not.**
   `runHandler` (`extensionHostRequests.ts`) logs every failure and defect of
   a verb, the bridge logs a non-refusal again (`SessionBridge.answer`), and
   a refusal is logged only on the extension. One owner (the bridge, logging
   refusals at debug) would make the logs agree; a log-only change, but both
   hosts' logs move.
4. **The desktop's focus port tells the service twice on subscribing.** Its
   `gained` stream (`desktopProjectBindings.ts`) offers once when the window
   is already focused and again from the project state's first element. The
   explicit offer is redundant; dropping it halves the `host.focus` calls at
   attach, which nothing reads twice, but it is a change on the wire.

Checked and left:

- The attention followers (`ProgressViewProvider.followAttention`,
  `followDesktopAttention`) share `attentionOf` and differ in their surfaces
  (a sidebar badge and an in-window reveal; a dock badge and OS
  notifications across projects).
- File following: the extension watches the disk for the launcher's lists
  (`followWorkspace`); the desktop's file tree follows TeXRA's own writes
  (`filesWritten`) and has no watcher. Different views, one predicate.
- The tool-edit preview's staging stays per host
  (`RT-tool-edit-staging-one-owner`); only its notices and focus moved.
- Startup order: both hosts open the global config, the project roots and
  the session through `openProjectSession.ts`; the scopes they hold them in
  differ by host lifetime (the extension's activation, the desktop's
  registry), so there is no one sequence to hoist.

## Skills, memory and run storage

The part over skill discovery (`packages/harness/src/skills/`), memory
(`packages/harness/src/agent/memory/`) and run storage
(`packages/harness/src/agent/storage/`) landed: the skill directory a step
no longer grants deleted (nothing has read `SkillCatalogEntry.directory`
since path protection went), the step's skill catalog filtered by the
step's contributors and bounded once inside `loadRuntimeSkillCatalog`
instead of in it and twice more in `step.ts`, the switched-off-source rule
stated once, `SkillSchema` deleted as a decode over values the loaders had
already validated, run storage's effects naming the tagged errors they fail
with instead of `Error`, and comments that described deleted rows and
joins. What it found and did not land:

1. **The run runtime still declares `Error` over run storage.** Now that
   `registrationRows`, `registerRun`, `activationRows`, `endRunRows` and
   `stopRun` (`packages/harness/src/agent/storage/runLifecycle.ts`) name
   their unions, their callers can follow: `endRun` and its neighbours in
   `packages/harness/src/agent/runtime/AgentRunLifecycle.ts`,
   `RunRegistry.stop` (`packages/harness/src/agent/runtime/runRegistry.ts`),
   `resumeRun.ts`, `forkRun.ts`, `delegation/childLaunch.ts` and the
   opening in `loop/runLoop.ts`. Each is compile-checked, but the sweep
   crosses the run loop and the registry, where other work is in flight;
   take it as its own change. Keep `Error` on the public ports whose hosts
   fail differently (`RunRecords` and `Session.listRuns` in
   `packages/harness/src/effect/sessionReads.ts` and `sessions.ts`, which a
   background service's session also implements, and the plugin-facing
   `ChildRunsShape` in `packages/harness/src/agent/runtime/ToolServices.ts`).
   Landed 2026-11-30: `RunRegistry.stop` and `RunsShape.stop` fail with
   `EndError`, `forkRun` and `forkSeed` with `Rejected` and the storage
   unions (so the fork request's `catchIf` reads `Rejected` alone),
   `openRun` and `afterTextResponse` in `runLoop.ts` with their storage
   errors, and `endVerdict` and `commitEnd` with the exit's own error type
   beside the store's. `endRun`, a process child's end, `RunRegistry.start`,
   the resume path and `childLaunch.ts` keep `Error`: they carry the run
   program's exit, which is `Error` until the loop's own failures are
   named. Landed 2026-11-30 evening: the loop's failures are named
   (`OpeningError`, `LoopError`, `AgentRunError`), and `endRun`,
   `RunRegistry.start`'s native launches (`rootRun`, the resume path,
   `childLaunch.ts`) and their callers carry the precise union. A process
   child's end keeps `Error` through the plugin's `ProcessTurn` and the
   launch's single error type:
   `.agents/docs/proposed/simplification/2026-11-30-evening-design-left-open.md`.

2. **`SkillIssueCode`'s `read_error` is a kind only one relabel reads.**
   Discovery marks a failed read of a source's own path `read_error` so
   that `discoverSkillSources` can relabel it `source_error` when the
   source is required (`packages/harness/src/skills/loadSkills.ts`); no
   other reader branches on it. Passing `required` into the scan would
   delete the code and the relabel, but the issue's `code` is written into
   the `texra skills list --ndjson` records
   (`packages/cli/src/commands/skills.ts`), an output other tools parse.
   Needs the owner's word on that output before the union shrinks.

3. **A step's catalog filters non-pinned tool plugins after discovery.**
   `loadRuntimeSkillCatalog` reads every tool plugin's bundled skills as
   on and drops those of plugins the step did not pin afterwards, while
   `Skills.enabled` reads a switched-off plugin's sources after every
   source that is on, so its skills never take a name. Two tool plugins
   shipping a bundled skill of the same name are the one case where the
   two disagree: in a step the first plugin's copy takes the name even
   when only the second is pinned, and the step lists neither. Reading the
   step's non-contributors as switched off (`DisabledSkills.plugins`)
   would make the rules one, at the cost of a precedence change in that
   case; not taken as a behavior change in a preserving pass.
