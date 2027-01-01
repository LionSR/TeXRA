# Rulings ledger

Status: implemented

Questions that are closed. A proposal that contradicts an entry cites it and
brings new evidence. How the code works today is in the code,
`packages/harness/docs/spec.md` and the `AGENTS.md` files, not here. When a
ruling is reversed or its code is deleted, delete the entry. Where an entry and
the code disagree, the code is right and the entry is a bug.

On 2026-12-22 the design notes behind these rulings were deleted and this file
was shortened. The full text, evidence and dates are at
`e7d8900a:.agents/docs/implemented/`. Refactors that were tried and refused are
in [`refuted-candidates.md`](../../refuted-candidates.md).

## Runs and history

- **The rows are the only truth for a run.** No snapshot, checkpoint row,
  second reducer or in-memory copy restates them. A persisted derivation is
  allowed only when rows rebuild it and win every conflict.
- **One process holds a project store**, for its connection's life, so every
  aggregate has one writer. There is no claim, no owner column and no lock file
  per workspace file.
- **One launch path.** Every run is forked from the session's context, never
  from its parent's fiber. The link to a parent is data.
- **A child is not bounded by its parent's tools.** It is offered what its own
  definition declares. Do not pass a parent's offered list into a launch.
- **When a parent resumes, children that a dead process left open are ended**, with
  their outcome unknown. Any child can be resumed as itself.
- **Background children share one count budget per session**, held for a whole
  activation. A launch over it waits. Awaited children are bounded per run instead.
  Partitioning by provider key was rejected.
- **Nothing resumes at open.** Interrupted runs are listed and a person resumes
  them. A blocked resume leaves the run interrupted with its reason; it does not
  fail it.
- **A call whose body started never runs again on resume.** Its outcome is unknown
  and the model decides. No person is asked.
- **A person forks only at a finished position**; `self()` also forks at the start of
  a turn. Reset and handoff were removed: fork, compaction and `/clear` cover them.
- **A context overflow forces a compaction and a retry**, not a failed run.
- **Retained outputs live in SQLite.** Files hold compiler scratch and each run's
  scratch directory, which is deleted with the run. The prompt names that directory
  by absolute path, never by a shell variable: a background script or a `self()`
  fork is another run, where the variable would name another directory.
- **SQLite stays on the host thread** until a measured stall it causes exceeds
  100 ms.
- **An orphaned project store is removed only by `texra doctor
  --prune-storage`.** An unmounted drive looks like a deleted root.
- **The run's model binding has one writer**, `applyPendingModelSwitch`
  (`packages/harness/src/agent/runtime/loop/modelSwitch.ts`). The row naming the new
  model commits inside the swap. A switch still undecided when the run ends binds
  nothing: the run's end commits its row, and the next resume binds it.
- **A run's model string names the effort it runs at** (`withChosenEffort`). The
  level saved for a model is read for a launch or a pick that names none, never
  for a run already bound.
- **A stop is one `run.stop` row, and its reason is who asked**: a person
  (`user`), the launcher (`released`, an agent's kill included) or a reached
  `cap`. It holds back the input queued before it (`isHeldBack`). Every stopped
  child is reported to its launcher, unless the launcher stopped it.
- **A reached spend cap is a reason a run cannot continue** (`capRejection`),
  not a stop to repeat. Its conversation goes on in a fork, which has no cap.
- **`stream_id` in the `log-usage` edge function is frozen**, the one external
  spelling of the run id.

Refused shapes: a task scheduler or flow engine, an event bus ordered by
registration, composition from YAML patches, JSONL storage, a second SQL dialect
or an asynchronous store (where the one SQLite store is kept is a driver's,
`packages/harness/src/shared/session/storeDriver.ts`),
documents as a second owner of run state, streamed text as rows.

## Messages between runs

- **A message is one row on the recipient's own input**, whoever sent it. The sender
  names only itself, and its place in the tree changes nothing about how the message
  is read.
- **`executions send` is the one way a run messages a run.** No second message tool
  and no per-run PubSub.
- **Any run may message any run in the project.** There is no hop limit, mailbox
  cap, kill switch or multicast address. A person stops a loop by stopping the
  runs.
- **A message is read before the run's next model request**, or at the turn's end with
  `holdUntil: 'turn'`. It never interrupts a request or a call.
- **Relay between processes is deferred.** It needs its own ruling against
  single ownership.

## Scripts

- **`await`, not `yield*`**, with results delivered to the script in commit
  order.
- **Only finished agent calls are reused** by a corrected script, keyed by
  prompt, options and the bytes of the files they name.
- **Starting an agent asks nobody.**
- **A script the model writes has no file.** A program is a file, started by name.
- **No per-call restart.** Stopping a child and asking again covers it.
- **Script-only is the only mode** (2026-11-14). In the two rounds measured, at
  `e7d8900a:.agents/docs/evidence/`, every clean run passed, at 11% to 18% lower cost
  per pass on one model and 56% to 66% on the other.
- **QuickJS on a worker**, not `node:vm` (no security boundary) or
  `isolated-vm` (native rebuilds on three hosts).
- **`searchTools` ranks in memory with BM25**, not SQLite FTS5, whose tokenizer does
  not split camelCase.

## Plugins and tools

- **A plugin is a value with a stable id**, composed from a list. Its switch
  withdraws everything it contributes. There is no runtime register call and no
  manifest format of our own.
- **Changes apply at the next step and are recorded there.** Nothing changes
  mid-call. A native module's change waits for the next process start.
- **Plugin state is a `plugin.fact` row** that the plugin's `factKinds` decode. A kind
  no loaded plugin registers is kept as written and blocks resume. A plugin has no
  event channel.
- **Descriptions are not part of a tool's identity.**

<a id="typed-rpc-deferral"></a>

- **Typed-RPC deferral (D11).** Outside plugins are data, MCP servers and
  out-of-process hooks. Typed-RPC plugins, `History.writer` and an open schema
  registry wait for a named plugin that cannot be those three. A native module
  runs in the process once its plugin is installed and on.
- **Installing or enabling a plugin loads it, with no trust question**, its native
  module, hooks, servers and later edits included, whether a person or the
  assistant did it (owner, 2027-01-01: the trust review was too defensive). Only
  the user's own install record names a plugin, so opening or cloning a project
  loads nothing it ships.
- **Hooks speak Claude Code's protocol, with one difference**, out of process. A
  hook that answers `ask` (or `defer`) has made no decision: the call runs, and a
  logged warning names the hook. `deny` blocks and `allow` is unchanged (owner,
  2027-01-01). LSP
  servers, the non-command handler types, async hooks, output rewriting and prompt
  blocking are not supported. There are no in-process hooks: typed extension points
  cover them.
- **MCP servers run over stdio or answer over Streamable HTTP**, on MCP 2026-07-28
  alone, from the user's own `mcp.json` and from installed plugins that are on. A
  checked-in `.texra/mcp.json` is not read: it would start processes, or send text
  to addresses, nobody asked for. Signing in (OAuth) is not supported: a server that
  needs a credential takes it in `headers`. MCP has deprecated the HTTP+SSE
  transport, so it is not added.
- **`defineTool`'s default `R` is SDK surface.** A cleanup does not retype it. It
  may carry guard kinds for network, process and MCP calls.
- **No provider-hosted web tools.** The local `web_search` and `web_fetch` are
  the one system. Hosted ones return only with both usage accounting and the
  `pause_turn` continuation.
- **No effects taxonomy, and no merged switch table** across the on/off stores:
  the second would split a plugin's switch from its install record.
- **Teams, agent files, "roster" and "multi-agent preset" are retired.**

## Approval, identity and privacy

- **Nothing is approved, and no setting changes that.** Commands, edits, tool
  calls, delegations, plugins and messages to other projects run unasked. The Ask mode, the run grants ("approve all in
  this task") and the launch approval are gone (2027-01-01): Auto-approve was the
  default, and under Ask the coding agents only half worked.
- **The assistant's question is all a run asks a person.** It waits where a host can
  show it. With nobody to answer, it is denied, never answered for them.
- **Bot confirms nothing** (owner, 2027-01-01). It starts and messages tasks, opens
  and closes projects, sends Slack messages as the user and posts the files it wrote
  at once. What limits it is who can reach it (the connected member alone), a request
  from a channel, which reads that channel and sends nothing as the user, the account
  check before a send, and its prompt. Text it reads in Slack or a file is the
  accepted risk.
- **A committed project file never answers for a person.**
- **`web_fetch` has no per-host prompt.** Its protection is refusing non-public
  addresses on every hop. Behind a proxy, name resolution is the proxy's to
  police.
- **There is no TeXRA account.** Sign-in to a provider is separate and stays.
- **Telemetry is anonymous metadata, on by default**, under a random install id
  that is never derived from the machine or a login. No id is created or sent
  while any opt-out is active. No content, paths or error text. No OpenTelemetry
  export.

## Subscriptions

- **Nothing changes who pays without a person deciding.** No fallback chain, no
  rotation between accounts, no silent move from a plan to a key.
- **A run keeps the account it bound.** A switch applies from the next binding.
- **One stored record per account**, never one list: two processes would lose
  each other's writes.
- **An account the provider signed out stays listed and in use** until the
  person acts.
- **Signing in again reuses an account's client id only when the person picked
  that account.** Adding one always registers a new client. Reuse on a guess
  locked people out.
- **Never use another tool's login.** Codex and Claude Code run as their own programs
  with their own sign-in. A settings card may read an account's name from it.
- **Copilot is not a model route.** The undocumented API needs a borrowed client
  id and risks the user's account. What was removed, its cost and the options
  are at
  `e7d8900a:.agents/docs/proposed/feature/2026-10-26-copilot-possibilities.md`;
  start from MCP if it is reopened.
- **The terminal's default model is the cheap one on purpose**
  (`CLI_CHEAP_START_MODEL`).
- **A model may delegate only to a model it was offered; a person may name any.**

## Effect

Rules R1 to R10, cited by number:

- **R1.** `Effect.run*` only at a host entry or an entry named in
  `oxlint.config.mts`. The SDK's own entry files run nothing.
- **R2.** A service is something independently implemented, acquired or
  substituted. Plain inputs stay arguments.
- **R3.** Layers follow lifetimes: process, session, run, call. "One provide at
  the entry" means one composition root, not one `provide` call.
- **R4.** The runtime is plain Effect: no graph, node or cursor.
- **R5.** Interruption is the cancellation. `AbortSignal` only where a foreign
  API takes one. The session close chain takes none.
- **R6.** Scopes own resources.
- **R7.** Expected failures are typed, bugs are defects, decisions are values.
- **R8.** One clock; tests advance it.
- **R9.** The product trace and operator logs stay separate.
- **R10.** A replacement deletes what it replaces in the same PR. No temporary
  adapters.

Also closed:

- **The SDK is Effect only.** No Promise entry, no `runAgent` wrapper.
- **Each composition root holds its runtime in a local.** No
  `ApplicationRuntime`, no process-wide runtime or workspace-roots accessor.
- **Files go through Effect's `FileSystem` and `Path`.** No port of our own.
- **`ConfigProvider.get` stays synchronous.** Effect `Config` is for `process.env`
  only.
- **`eventlog`, `workflow` and `cluster` stay out**: they duplicate the run history
  and resume. `effect/ai` is used for MCP only. A new unstable family needs a stated
  exit.
- **Each model call counts its own resends.** The ±20% capped backoff and the
  `[1, 2)` one are two contracts.
- **The desktop PTY host's session map, resize and dispose stay synchronous.**

## Errors

- **Classify once, at the provider boundary. Retry in one loop. Record a run's
  failure once, on its `run.end`. Present it once per host.**
- **Only error kinds with a real producer exist.**
- **Provider SDK retries stay off.** They hide attempts from the budget.

**Catch budget.** Only these catch; everything else returns typed failures:
host entries, the provider boundary, the tool boundary, the run's end, listener
isolation, cleanup, and reads where absence is a normal answer. A catch anywhere
else is classified under §15 of the review checklist.

## Packages and state

- **App → harness → llm, one way.** The harness names no app plugin. Where a
  project's files and commands are is a session's `machine`: Effect's own
  `FileSystem` and `ChildProcessSpawner`, no port of ours. The checks a store
  driver must pass are published (`@texra-ai/worldline/testing`): whoever writes
  a driver runs them.
- **A tool checks `working_directory` when it runs**, not in its schema, which cannot
  know the project.
- **`config.json` is additive-only from 1.0.** A released key keeps its meaning.
- **A project file has one write operation**, run by the process that holds the
  project. While the service link is down the window writes and logs a warning.
- **Current values are rows in one table**, one row per key, outside the event
  history.

## Interface

- **"Task" is what the person started; "agent" is what it started.** "Run",
  "session" and raw ids stay out of the copy.
- **A script is shown as its title and calls.** The code is one click away.
- **Fork from the person's own messages and from a task's end**, nothing finer.
- **MCP servers are read-only in Settings**, with a button to open the file.
- **The chat TUI never takes the alternate screen.** One-shot prompts do.
- **The host transport carries the view's inputs**, never a view or a patch, which
  would be a second reducer.

## Process

- **No merge queue** until combined merges break `main` often enough to cost
  more than one.
- **Journey checks are run by hand, on cheap models only.**
- **Test isolation:** `vmThreads` breaks `instanceof Error`; `resetModules` in
  shared setup reloads the heavy graphs. Both were measured and dropped.
- **Host validation finds a project store with `resolveWorkspaceStoragePath`**,
  never by folder name: two projects can share one.
