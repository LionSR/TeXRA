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
