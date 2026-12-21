# Architecture

To install Worldline and run a first agent, start with [Worldline](/worldline).

[`@texra-ai/worldline`](./harness/) and [`@texra-ai/llm`](./llm/) are TeXRA's runtime packages, written in [Effect](https://effect.website). The VS Code extension, desktop app, and CLI are hosts over these two packages.

> **0.x:** Both packages are versioned independently of the TeXRA app and may change in any `0.x` minor release.

## Design rules

### 1. The SQLite log is the execution state

The harness appends model responses, tool results, approval grants, context edits and child launches to the project's SQLite database. A persistent session uses `<namespace>.project-v1.db` (`harness.project-v1.db` by default, `texra.project-v1.db` in TeXRA). Without `{ persistent: true }`, the database lives in memory.

- **One writer per storage root.** Each project store is locked exclusively by the process that opened it (opening the same store from a second process is refused), and all durable writes go through the session publisher in enqueue order. Each run is one aggregate of that store, keyed by its run id; a plugin's durable state is a versioned `plugin.fact` row on a run ([`FactKind`](./harness/plugins#factkind)).
- **One reducer for live steps and recovery.** Appending a batch of rows updates the run's state through the run reducer, and the loop reads its next action from that returned state. Resuming an interrupted run in a later process replays the committed rows through the same reducer.
- **Three authorities, kept separate:**
  1. **History rows** hold the facts needed for recovery. A pending question lives in the process running the tool. Its answer affects the tool result, and a grant remains in force through the `approval.policy` row.
  2. **Current values** ([`Settings`](./harness/plugins#settings), [`CurrentValues`](./harness/plugins#currentvalues)) hold mutable configuration and feature switches.
  3. **Live trace events** ([`run.events`](./harness/#run)) carry transient streaming chunks (`stream.chunk`) that are never stored as rows.

### 2. Core makes durable decisions; hosts handle presentation

Every decision whose outcome is recorded—starting or rejecting a run, granting an approval bypass, a call's result (an approval request's outcome included), or finishing a run—is made in the harness and committed as a row.

A host supplies [`AgentPlatform`](./harness/#agentplatform) ports at startup ([`nodePlatform`](./harness/node#nodeplatform) builds the Node.js defaults), renders [`SessionView`](./harness/schemas#sessionview) and [`TranscriptView`](./harness/schemas#transcriptview), and sends [`RuntimeCommand`](./harness/schemas#runtimecommand) commands through [`session.request(...)`](./harness/#session) (`request.decide`, `followUp.send`, `run.stop`, `run.fork`, `run.model`, `run.compact`, `policy.set`).

### 3. Nested Effect scopes

Neither package calls `Effect.runPromise`, `runSync`, or `runFork`; the host or embedding program runs the Effect at its entry point. Resources belong to five nested scopes:

1. **Process** ([`Sessions.layer`](./harness/#sessions) / [`processLayer`](./harness/host#processlayer)): platform ports, [`ToolRegistry`](./harness/plugins#toolregistry), and open sessions.
2. **Session** ([`sessions.open`](./harness/#sessions)): one SQLite store, the single-writer publisher, [`SessionView`](./harness/schemas#sessionview), [`session.request`](./harness/#session), and the run registry.
3. **Run** ([`session.start`](./harness/#session) / [`session.resume`](./harness/#session)): one run's fiber, its place in the session's run registry, and its trace stream. Top-level runs and delegated child runs alike start on the session scope; parentage is row data (`run.start.parent`), not fiber nesting.
4. **Step**: pins the current tool catalog generation and approval policy for one model round.
5. **Call**: one model attempt or one tool execution, scoped so its stream, file uploads, and request waits close when the call ends.

Service tags hold capabilities fixed for their scope; per-run values (`runId`, a request's wait handle) are passed as arguments.

### 4. Single execution loop and plugin architecture

Every run executes on the same loop. [`codemode`](./plugins-and-codemode#codemode-script-and-tool-discovery) provides the `script` tool—a QuickJS worker that calls the run's tools (`await tools.read_file(...)`, `await subagent(...)`, `await self(...)`), each call recorded like a direct one—and [`Plugin`](./harness/plugins#plugin)s contribute tools, prompt sections, Effect layers, versioned durable rows (`FactKind`), and programs started by name (`Program`).

The harness's own tools are six plugins of that same type ([`harnessBuiltins`](./plugins-and-codemode#built-in-plugins-harnessbuiltins)). The TeXRA app passes the same six plus eight of its own, including LaTeX, Lean, Wolfram, coding-agent integrations, and its LaTeX programs. Embedders pass their own plugin list to `Sessions.layer({ platform, plugins, client })`; omitted built-ins are not loaded. Switching off a listed plugin releases its layers once their last user finishes, even when no run is active. The next step omits its tools and prompt section. Previously committed rows stay in the store.

Third-party plugins are reviewed and trusted before they load. The harness reads Claude Code and Codex plugin layouts (`skills/`, `commands/`, `agents/`, `.mcp.json`, `programs/`), connects to MCP servers, and runs hooks as separate processes. An installed plugin may also ship a native `harness.mjs` entry that returns a `Plugin`: once explicitly trusted at its file digest, it runs in-process from a snapshot of the trusted files, loaded once when the process first reads its plugins; a change to it takes effect at the next process start.

The loop, the store and its single writer, requests, retries and model access are not plugins. They implement rules 1 to 3, so a plugin can add a tool but cannot change when the tool's result is recorded or whether a crashed run resumes.

## Handles: `Sessions`, `Session`, and `Run`

| Handle                                                                          | Scope                | Operations                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **[`Sessions`](./harness/#sessions)**                                           | Process              | `open(roots, options?)`, `close(roots)`, `closeAll`, `list`, `projects`. Provided by `Sessions.layer({ platform, plugins, client })`.                                                                                                                                                                                                                                                                   |
| **[`Session`](./harness/#session) / [`LocalSession`](./harness/#localsession)** | Project storage root | `start(input)`, `resume(runId, input?)`, `request(runtimeCommand)`, `attach({ approve })`, `view.current()`, `view.changes`, `view.subscribe(set)`, `view.watch(subscription)`, `view.read(runIds)`, `listRuns(query?)`, `records`, `deleteRuns(target)`; a `LocalSession` adds `runResult(runId, activation)`, `held`, `view.head()`, `view.eventBatches(from)`, `storeMovedAside`, `emit`, `drained`. |
| **[`Run`](./harness/#run)**                                                     | One run              | `runId`, `activation`, `events` (`Stream<AgentEvent, RunFailure>`, readable any number of times), `view` (`Stream<SessionView>`), `result` (`Effect<RunEnd, RunFailure>`). Stop a run with the `run.stop` request.                                                                                                                                                                                      |

## Package entries

Exports are split by runtime environment so browser and webview bundles never pull in Node.js built-ins or vendor SDKs:

| Entry                                                    | Environment  | Contents                                                                                                                                           | Guide & Reference                                                                  |
| -------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [`@texra-ai/worldline`](./harness/)                      | Any (Effect) | `Sessions`, `Session`, `LocalSession`, `Run`, and tagged errors for embedders                                                                      | [Durable Protocol](./durable-protocol) · [Reference](./harness/)                   |
| [`@texra-ai/worldline/schemas`](./harness/schemas)       | Browser-safe | Effect Schemas, `SessionView` / `RunView` / `TranscriptView` types, view queries, `RuntimeCommandSchema`, approval policies, `TraceDocumentSchema` | [Views & Transcripts](./views-and-transcripts) · [Reference](./harness/schemas)    |
| [`@texra-ai/worldline/transcript`](./harness/transcript) | Browser-safe | `openSessionView`, `WatchSession`, `TranscriptRow`, `ToolRowModel` sections, `rowHeadline`, `transcriptText`, `elideText`                          | [Views & Transcripts](./views-and-transcripts) · [Reference](./harness/transcript) |
| [`@texra-ai/worldline/builtins`](./harness/builtins)     | Any (Effect) | `harnessBuiltins` (`codemode`, `fileOps`, `goal`, `memoryWorkflow`, `multiAgent`, `web`)                                                           | [Plugins & Codemode](./plugins-and-codemode) · [Reference](./harness/builtins)     |
| [`@texra-ai/worldline/plugins`](./harness/plugins)       | Any (Effect) | `defineTool`, `definePlugin`, `ToolContext`, `launchProcessChild`, `Settings`, `WorkspaceFs`, `Secrets`, edit approvals                            | [Plugins & Codemode](./plugins-and-codemode) · [Reference](./harness/plugins)      |
| [`@texra-ai/worldline/node`](./harness/node)             | Node.js      | `nodePlatform(options)`, workspace roots, SQLite database handles, command execution, binary probing, atomic file writes                           | [Reference](./harness/node)                                                        |
| [`@texra-ai/worldline/host`](./harness/host)             | Node.js      | `processLayer`, program launches, skills, installed plugins, and model options for full application hosts (no stability guarantee)                 | [Reference](./harness/host)                                                        |
| [`@texra-ai/llm`](./llm/)                                | Browser-safe | `Model` (`prepareTurn`, `streamTurn`), `completedTurn`, `ModelError`, `selectModel`, `decideModelRoute`, `turnCost`                                | [Model Layer](./model-layer) · [Reference](./llm/)                                 |
| [`@texra-ai/llm/node`](./llm/node)                       | Node.js      | `bindModel(spec)` and subscription OAuth flows (`codex`, `xai`)                                                                                    | [Model Layer](./model-layer) · [Reference](./llm/node)                             |
