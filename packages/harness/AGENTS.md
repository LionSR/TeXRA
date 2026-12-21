# Harness package guidelines

Folder-scoped addition to the root [AGENTS.md](../../AGENTS.md) for
`packages/harness` (`@texra-ai/worldline`). The directory map is
[`src/README.md`](../../src/README.md), and the runtime's module map is
[`packages/harness/src/agent/runtime/README.md`](src/agent/runtime/README.md).

## Layer order

`scripts/check-import-boundaries.mjs` defines the ordered source directories
and runs in `npm run gate:invariants`: an import between directories points to a
lower layer, and `agent/` and `tools/` are the one pair that may use each other.
Lint also refuses runtime import cycles.

- `utils/` is host-agnostic, not browser-safe. A module in the closure of the
  `./schemas` or `./transcript` entry must stay browser-safe.
- `shared/` holds wire contracts and UI-shared message types and takes no new
  `@agent/*` import.
- Hosts and the app hold a session as the public `Session` or `LocalSession`
  (`packages/harness/src/effect/sessions.ts`) and never name the services
  behind it.

## Configuration, storage, and workspace files

- **Raw config paths.** Read with `config.get(path)` on the `ConfigProvider` the
  caller holds and write with its `update(...)`. There is no change-notification
  API.
- **Catalog settings.** A setting is a row declared by its owner: the harness's
  in `packages/harness/src/shared/state/stateSettings.ts` (provider rows in
  `providerSettings.ts` beside it), TeXRA's in
  `packages/texra/src/shared/settings/texraSettings.ts`, a plugin's in its own
  settings module.
  - Read and write with `Settings.get(stores, ROW)` / `.set` / `.reset`
    (`packages/harness/src/shared/config/settings.ts`), passing the row, never
    its key. `stores` are the slots the caller holds; there is no ambient reader.
  - Keys in code are relative to the catalog's `namespace`; the catalog's
    `storedKey` adds it where a key is stored or shown. Look a stored key up
    once with `byStoredKey`.
  - Every row carries a `title` and `description`. Where TeXRA shows a harness
    row is the app's fact, in
    `packages/texra/src/shared/settings/settingSurfaces.ts`.
  - The config provider alone decides which scope answers for a key: a
    `configTarget: 'global'` or `'local'` row ignores the project file, except
    that a `projectMayOptOut` row takes a project's opt-out, never its opt-in.
  - A write reachable from a settings UI goes through `applyStateSettingUpdate`
    (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`), which
    guards the open workspace and announces the write's consequences.
- **Files.** Inside Effect, use the rooted services (`WorkspaceFs` and
  `StorageFs` in `@platform/rootedFs`), which refuse a path escaping their root.
  Outside it, the helpers in `@utils/files/workspaceFS` and
  `@common/storage/storageLayout` take the root as an argument. In the app,
  discover files with `workspaceFiles` or `workspacePaths`
  (`packages/texra/src/common/files/workspaceFileListing.ts`).

## Agent execution

- A chat run carries what it is on its `AgentConfig`
  (`packages/harness/src/shared/schemas/agentConfig.ts`): its `system` text,
  `tools` and `label`, so a resume reads nothing else. Which options a start
  takes is stated on `StartOptionsSchema`
  (`packages/harness/src/shared/session/runtimeRequest.ts`).
- Launch a root run with `session.start`, and resume a stored one with
  `session.resume`. Only a caller that owns the `runId` reaches `executeAgent`.
- Every child is a run that ends. Its `run.end` transaction queues its report on
  the input of each run it worked for, and a later message to it is a resume.
- Attach presentation and approval behavior to the session's `Interactions`.
- A new provider or subscription plan is data, not a handler class:
  `docs/dev/adding-a-model-provider.md` lists what each one touches.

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
- **Write points are the contract.** The request context's blobs commit before a
  billed request leaves the process; an accepted background operation's
  `accepted` row before it is observed; the `response` row before any tool
  dispatches; `tool.intent`, naming the call alone, as each call's body starts
  (after hooks, guard and approval); `tool.result` before the loop continues; a
  `run.position` for every wait; a `run.end` for every end.
- **A run's input queue is its own.** It opens its follow-up reader in its own
  scope (`claimFollowUps`), and a launch hands it nothing of the launcher's
  context but its `LaunchKeys`. Only the run's reader delivers a scheduled note,
  once and no earlier than its due time.
- **Model calls retry in memory.** A turn's attempts live in
  `ModelInvoker.invoke`, a call off the rows in `callModel`
  (`runtime/run/modelCall.ts`). A failed attempt writes nothing, and a resume
  sends the turn anew unless the provider accepted a background operation.
  Provider SDK retries stay disabled.
- **Hooks leave no row.** After a restart, a point whose effect had not
  committed runs its hooks again.
- **Requests are a closed set, held in memory.** The kinds a run asks a person
  are the harness's own (`packages/harness/src/shared/schemas/request.ts`); a
  plugin opens none. A request blocks the call that opened it and is never
  written: its outcome is the call's `tool.result`, and only a grant is durable
  (`approval.policy`).
- **Interruption is the fiber's.** A durable append is uninterruptible, and no
  `AbortSignal` is threaded inside the loop. A stop records `run.stop` before
  interrupting. Every exit after opening reaches `endRun`, whose transaction
  commits `run.end` and the report deliveries together. A run with no explicit
  stop stays unfinished and resumes from its rows.

## Plugin table

The plugins a run sees are the app's listed ones (`processLayer`'s `plugins`)
and the native ones the process loaded
(`packages/harness/src/tools/nativePlugins.ts`).

- Native plugins load once per process, from their own copy, when the table is
  first read. Trusting, enabling, disabling or editing one takes effect at the
  next process start, and listing, installing or reviewing one runs none of its
  code. One that fails to load is withheld with its reason in every step's
  warnings; nothing stands in for it.
- A native plugin contributes no row kinds, switch, probe, external agents or
  injected tools. The host, not its definition, decides how its tool runs: every
  call has the gate and deadline of an MCP server's tool.
- A resumed step offers a native tool only while the trust digest it recorded is
  loaded. A resume runs no started call again: it ends with its outcome unknown.
- Only a person can trust native code, whatever the approval policy, and that
  includes enabling again one they disabled. If no person can be asked, it is
  denied.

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
  codec. A row this build cannot read is skipped with a warning, and its run
  reads and resumes from the rest. Bump a kind's version when an older build's
  row would read wrong; delete a kind outright.
- A file SQLite reports damaged is renamed aside and a fresh store opened.

## Core quality

`npm run gate:invariants` fails when `config/api-reports/` or the API reference
in `packages/{harness,llm}/docs/api/` differs from the package exports, so a
public-surface or TSDoc edit lands with the diff of `npm run docgen`. A merge
keeps the branch's copy of those files: after merging `main`, run
`npm run docgen` before committing.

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
