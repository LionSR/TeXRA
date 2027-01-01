# Harness package guidelines

Folder-scoped addition to the root [AGENTS.md](../../AGENTS.md) for
`packages/harness` (`@texra-ai/worldline`). The directory map is
[`src/README.md`](../../src/README.md), and the runtime's module map is
[`packages/harness/src/agent/runtime/README.md`](src/agent/runtime/README.md).

## Layer order

`HARNESS_LAYERS` in `oxlint.config.mts` lists the source directories lowest
first, and lint enforces it: an import between directories points to a lower
layer. Lint also refuses runtime import cycles.

- `tools/` is what a tool and a plugin are: the contract, the plugin table and
  the process's catalog. `agent/` runs them. `builtins/` is the harness's own
  tools, written against both, so nothing in `agent/` can name one.
- `utils/` is host-agnostic, not browser-safe. A module in the closure of the
  `./schemas` or `./transcript` entry must stay browser-safe.
- `shared/` holds wire contracts and UI-shared message types and takes no new
  `@agent/*` import.
- Hosts and the app hold a session as the public `Session` or `LocalSession`
  (`packages/harness/src/effect/sessions.ts`) and never name the services
  behind it.

## Configuration, storage, and workspace files

- **Settings.** A setting is a row declared by its owner: the harness's in
  `packages/harness/src/shared/state/stateSettings.ts`, TeXRA's in
  `packages/texra/src/shared/settings/texraSettings.ts`, a plugin's in its own
  module. The config files alone store it. Read it with the synchronous
  `Settings.get(config, ROW)` and write it with `.set` / `.reset`, passing the row,
  never its key. Every row has a `title` and `description`; where TeXRA shows it is
  in `packages/texra/src/shared/settings/settingSurfaces.ts`.
- **Application state** is what the app remembers that is not a setting (the
  switched-off tools, the installed plugins, the models shown): the `AppState`
  service over the global SQLite store, through `Settings.state` / `.setState`.
- **Keys** in code are relative to the catalog's `namespace`. `storedKey` adds it
  where a key is stored or shown, and `byStoredKey` looks one up.
- **Scope.** The config provider alone decides which file answers. A
  `configTarget: 'global'` or `'local'` row ignores the project file, except that a
  `projectMayOptOut` row takes a project's opt-out, never its opt-in. With no
  folder open only a `global` row can be written.
- **Following a setting.** A read sees another process's edit; nothing announces it.
  A write in this process emits `settingChanged` with the row's key.
- **A write a settings UI can reach** goes through `applyStateSettingUpdate`
  (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`), which guards
  the open workspace and announces the consequences.
- **Files.** Read and write through the `FileSystem` in context, never `node:fs`,
  with absolute paths: a session's project can be on another machine
  (`WorkspaceRoots.machine`), and the host's own folders are not. A
  path a model names is resolved by `resolveToolPath`, and a run's own files by
  `@common/storage/storageLayout`, which takes the storage root as an argument. The
  app discovers files with `workspaceFiles`
  (`packages/texra/src/common/files/workspaceFileListing.ts`).

## Agent execution

- A chat run carries what it is on its `AgentConfig`
  (`packages/harness/src/shared/schemas/agentConfig.ts`): its `system` text,
  `tools` and `label`, so a resume reads nothing else. Which options a start
  takes is stated on `StartOptionsSchema`
  (`packages/harness/src/shared/session/runtimeRequest.ts`).
- Launch a root run with `session.start` and resume one with `session.resume`. Only a
  caller that owns the `runId` reaches `executeAgent`.
- Every child is a run that ends. Its `run.end` transaction queues its report on the
  input of each run it worked for, and a later message to it is a resume.
- A new provider or plan is data, not a handler class: a `MANIFEST` entry in
  `packages/llm/src/providers/providerPlugins.ts`, or a `PLAN_ROUTES` row in
  `packages/llm/src/errors.ts`. The compiler then stops at each place that needs a
  decision. It does not check the llm-zoo release and its pin in
  `packages/llm/package.json`, which models a plan serves, the reasoning quirks in
  `packages/llm/src/models/reasoningChoice.ts`, or the setup probe and sign-in
  commands.
- A project store is held exclusively: a second layer or process over the same
  storage root is refused. Shut down by closing the session's scope before disposing
  the runtime (`packages/cli/src/runtime/platform/initPlatform.ts`).
- Whether anyone can answer a question is read as it is asked
  (`Questions.answerable`), so a host attached mid-run answers the next one. A
  client with nobody to ask (`texra run`) denies its run's questions itself.

## Run loop architecture

A run is one Effect program in `packages/harness/src/agent/runtime/loop/`
(`runToolUse` in `loop/runLoop.ts`), with no cursor and no graph.

- **State is row data.** The loop holds no copy of the conversation: it
  continues from the `RunState` that `RunCell.append` returns, so live and
  resume are one function. Every fact the loop branches on is a row field; no
  row restates loop state. Ask a script run's facts through the predicates in
  `packages/harness/src/shared/schemas/runRecords.ts`, never the raw field.
- **Services come from context**, provided once at the `executeAgent` boundary
  or captured by the session layer. No services bag.
- **Write points are the contract.** What a step offers (`tools.offered` and its
  blobs) commits before a billed request leaves the process; an accepted background operation's
  `accepted` row before it is observed; the `response` row before any tool
  dispatches; `tool.intent`, naming the call alone, as each call's body starts
  (after hooks and guard); `tool.result` before the loop continues; a
  `run.position` for every wait; a `run.end` for every end.
- **A run's input queue is its own.** It opens its follow-up reader in its own
  scope (`claimFollowUps`), and a launch hands it nothing of the launcher's
  context but its `LaunchKeys`. Only the run's reader delivers a scheduled note,
  once and no earlier than its due time. When a queued row is readable and
  which rows a reader takes are decided once, in
  `packages/harness/src/agent/followUp/FollowUpReader.ts`, and what a Stop
  does to each kind of input in `AFTER_STOP`
  (`packages/harness/src/shared/schemas/followUp.ts`). The inbox, the
  session's resumes, the stop, the session view and every reader ask them.
- **Model calls retry in memory**, through one loop (`resending`,
  `packages/harness/src/agent/runtime/resend.ts`), for a turn's call and a call
  off the rows alike. A failed attempt writes nothing, and a resume
  sends the turn anew unless the provider accepted a background operation. The
  failure that ends a turn is a field of the `waiting` it leaves, with the time
  the loop sends the turn again when a plan's limit resets.
  Provider SDK retries stay disabled.
- **Hooks leave no row.** After a restart, a point whose effect had not
  committed runs its hooks again.
- **A question is all a run asks a person, and it is held in memory**
  (`packages/harness/src/shared/schemas/request.ts`). A command, an edit, a
  delegation, a plugin or a message to another project asks nobody, and a hook
  that answers `ask` lets the call run with a warning. A question blocks the call
  that opened it and is never written: its outcome is the call's `tool.result`.
- **Interruption is the fiber's.** A durable append is uninterruptible, and no
  `AbortSignal` is threaded inside the loop. A stop records `run.stop` before
  interrupting. Every exit after opening reaches `endRun`, whose transaction
  commits `run.end` and the report deliveries together. A run with no explicit
  stop stays unfinished and resumes from its rows.

## Plugin table

The plugins a run sees are the app's listed ones (`processLayer`'s `plugins`)
and the native ones the process loaded
(`packages/harness/src/tools/nativePlugins.ts`).

- They load once per process, when the table is first read. Installing, enabling,
  disabling or editing one takes effect at the next start, and listing or
  installing one runs none of its code. One that fails to load is withheld with its
  reason in every step's warnings.
- One contributes no row kinds, switch, probe, external agents or injected tools, and
  its tools run under the deadline of an MCP server's.
- A resumed step offers a native tool only while the digest it recorded is
  loaded. A call that had started is not run again: its outcome is unknown.
- Installing or enabling one is what loads it, by a person or by a run. Only the
  user's install record names a plugin: what a project folder holds is never read
  as one.

## Event channels and cards

- Facts a run's trace emits extend `AgentEvent` and reach the log through
  `runEventDraft`. Facts the session authors extend `SessionRow` and commit
  through the log's `transact`
  (`packages/harness/src/shared/session/sessionLog.ts`). No `bus.emit` from a VS
  Code-free zone and no new subscribe surface; `emitAppSignal(...)` carries only
  app-lifecycle signals, not run or session progress.
- **One publisher.** Every write to a session's event table is a job of
  `SessionEvents`, run where it is called as one synchronous turn, so commit
  order is call order. A job awaits nothing: a file read, another fiber or a
  timer inside one breaks that. The publisher also holds the live text, the
  local facts and the newest rows, so a reader takes them in one step where they
  agree. Add no second holder of that text, no queue per reader and no second
  way to learn of a commit.
- **A tool card is its call's rows.** The row that issues a call opens its card
  and the call's `tool.result` closes it, live and cold alike
  (`packages/harness/src/controllers/session/rowReader.ts`). A stage is a
  script's calls, projected from the `script` card that issued them. What a tool
  prints while running is transient text on the card id (`ToolContext.emit`). No
  tool-side start card, durable progress row or second append path.
- **A model's text is its response row.** It streams live into the transcript
  rows the committed response fills, and an attempt that fails mid-stream stores
  nothing. A diagnostic is `Effect.logDebug`, never a row.

## Storage format

`packages/harness/src/controllers/session/storeSchema.ts` holds two DDL lists,
each with its own stamp: a project store's (`PROJECT_SCHEMA`) and the global
store's (`GLOBAL_SCHEMA`).

- A table or column changes only with a stamp bump. A store with another stamp
  fails the open unchanged; there is no migration.
- Row kinds carry their own versions
  (`packages/harness/src/shared/schemas/rowVersions.ts`), read only by the row
  codec. A row this build cannot read is skipped with a warning. Raise a kind's
  version when an older build's row would read wrong; delete a kind outright.
- From the first release on, a kind a run is rebuilt from (that file names them)
  only gains optional fields: raising its version makes every earlier
  conversation that holds such a row unreadable.
- A file SQLite reports damaged is renamed aside and a fresh store opened.
- Where a store is kept is the process's `StoreDriver`
  (`packages/harness/src/shared/session/storeDriver.ts`): files, or a Durable
  Object, which refuses `BEGIN`, `SAVEPOINT` and most `PRAGMA`s. A setting of the
  file belongs in `packages/harness/src/platform/defaults/fileStore.ts`, never in
  a statement a layer above it runs. Declare no constraint `DEFERRABLE`: one that
  fails at the commit resets a Durable Object.
- Where a script runs is the `ScriptThread` its `codemode` is given
  (`packages/harness/src/agent/codeSandbox/scriptThread.ts`): a worker thread, or
  the current one in a Durable Object. What holds for every script (its calls,
  deadline and errors) belongs in `codeSandbox.ts` there, not in a thread. In a
  Worker the clock stands still while code runs, so no limit there can read it.
- After changing the DDL, a driver, the code sandbox or the HTTP transport, run
  `corepack pnpm --filter @texra-ai/worldline run example:packed --runtimes`.
- Many Durable Objects share one JavaScript process, and the platform fails a
  fiber that one object's code resumes for another. State that fibers wait on
  belongs to a service, not to a module, unless its key is a path: each object
  has paths of its own.

## Tool input schemas

The nullable-optional rule is in root `AGENTS.md` "Effect Schema Patterns".

- **A tool with commands is a `Schema.Union` of tagged structs**, each branch
  written for itself. `convertToolSchema`
  (`packages/harness/src/tools/core/toolSchema.ts`) shows it to the model as one
  object, and dispatch decodes with the union. OpenAI-compatible providers fill
  other commands' fields with `null`, so never add a check that rejects unknown
  keys to a branch.
- A union-branch field with a default uses `nullishWithDefault`
  (`packages/harness/src/tools/core/inputSchema.ts`): `withDecodingDefault`
  alone lets an explicit `null` through.
- **Design for the model's first call.** A parameter with an obvious default is
  optional, with the default applied at dispatch; a required parameter models
  routinely omit is a tool bug. Keep a description that enumerates dispatch
  behavior in step with the dispatch table.
- **A limit protects the person or the process**, and says which. How long a
  command may run, how many results come back and when to wake are the model's
  to judge: bound them only where something breaks past the bound. Reject what
  is past it; never change the value the model gave.
