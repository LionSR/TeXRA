# Rulings ledger

Status: implemented

Questions that are closed. A proposal that contradicts an entry cites it and
brings new evidence. How the code works today is in the code,
`packages/harness/docs/spec.md` and the `AGENTS.md` files, not here. When a
ruling is reversed or its code is deleted, delete the entry.

On 2026-12-22 the design notes behind these rulings were deleted and this file
was shortened. The full text, evidence and dates are at
`e7d8900a:.agents/docs/implemented/`. Refactors that were tried and refused are
in [`refuted-candidates.json`](../../refuted-candidates.json).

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
  definition declares, under the session's gates. What it may do is the approval
  policy's. Do not pass a parent's offered list into a launch.
- **Awaited children belong to the call that awaits them**: resuming one goes
  through its parent. A detached child resumes on its own.
- **Child runs share one count budget per session**, taken around each turn. A
  launch over it waits. Partitioning by provider key was rejected.
- **Nothing resumes at open.** Interrupted runs are listed and a person resumes
  them. A blocked resume leaves the run interrupted with its reason; it does not
  fail it.
- **An interrupted call re-runs only when marked safe to replay.** Otherwise its
  outcome is unknown and the model decides. No person is asked.
- **Fork only at a finished position.** Reset and handoff were removed: fork,
  compaction and `/clear` cover them.
- **A context overflow forces a compaction and a retry**, not a failed run.
- **`replay` and `parallelSafe` stay two flags.** One read/write/external class
  would delete neither.
- **Retained outputs live in SQLite.** Files hold compiler scratch only.
- **SQLite stays on the host thread** until a measured stall it causes exceeds
  100 ms.
- **An orphaned project store is removed only by `texra doctor
  --prune-storage`.** An unmounted drive looks like a deleted root.
- **The run's model binding has one writer**, `run.swapModel`
  (`packages/harness/src/agent/runtime/run/AgentRun.ts`). A swap closes the old
  binding's scope at once, and its rows commit inside the swap.
- **`stream_id` in the `log-usage` edge function is frozen**, the one external
  spelling of the run id.

Refused shapes: a task scheduler or flow engine, an event bus ordered by
registration, composition from YAML patches, JSONL storage or a second backend,
documents as a second owner of run state, streamed text as rows.

## Messages between runs

- **A message is one row on the recipient's own input**, whoever sent it. The
  recipient's side decides the relation; the sender never states it.
- **Any run may message any run in the project.** There is no hop limit, mailbox
  cap, kill switch or multicast address. A person stops a loop by stopping the
  runs.
- **Messages land at a turn boundary**, never mid-turn.
- **Relay between processes is deferred.** It needs its own ruling against
  single ownership.

## Scripts

- **`await`, not `yield*`**, with results delivered to the script in commit
  order.
- **Only finished agent calls are reused** by a corrected script, keyed by
  prompt, options and the bytes of the files they name.
- **One approval per script** covers the agents it starts. Its other calls ask on
  their own.
- **A script the model writes has no file.** A program is a file, started by name.
- **No per-call restart.** Stopping a child and asking again covers it.
- **Script-only is the default** (2026-11-14). The two measured rounds are at
  `e7d8900a:.agents/docs/evidence/`: every clean script-only run passed, at 18%
  and 66% lower cost per pass on the two models tried.
- **QuickJS on a worker**, not `node:vm` (no security boundary) or
  `isolated-vm` (native rebuilds on three hosts).

## Plugins and tools

- **A plugin is a value with a stable id**, composed from a list. Its switch
  withdraws everything it contributes. There is no runtime register call and no
  manifest format of our own.
- **Changes apply at the next step and are recorded there.** Nothing changes
  mid-call.
- **Plugin state is a typed case of the one closed event schema**, readable
  whether the plugin is on or off. A plugin has no event channel.
- **Descriptions are not part of a tool's identity.**

<a id="typed-rpc-deferral"></a>

- **Typed-RPC deferral (D11).** Outside plugins are data, MCP servers and
  out-of-process hooks. Typed-RPC plugins, `History.writer` and an open schema
  registry wait for a named plugin that cannot be those three. A native module
  runs in the process only once a person trusts it at its digest.
- **Hooks speak Claude Code's protocol unchanged.** Trusting them trusts a child
  process with the user's own rights, and the prompt says so. LSP servers, the
  non-command handler types, async hooks, output rewriting and prompt blocking
  are not supported.
- **MCP is stdio only**, from the user's own `mcp.json`. A checked-in
  `.texra/mcp.json` is not read: it would start processes nobody approved.
- **`defineTool`'s default `R` is SDK surface.** A cleanup does not retype it. It
  may carry guard kinds for network, process and MCP calls.
- **No provider-hosted web tools.** The local `web_search` and `web_fetch` are
  the one system. Hosted ones return only with both usage accounting and the
  `pause_turn` continuation.
- **No effects taxonomy, and no merged switch table** across the on/off stores:
  the second would split a plugin's switch from its trust record.
- **Teams, agent files, "roster" and "multi-agent preset" are retired.**

## Approval, identity and privacy

- **A committed project file never grants approvals.** Users keep project scope
  through their own override.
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
- **Never read another tool's login files.** Codex and Claude Code run as their
  own programs with their own sign-in.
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
- **Settings are read synchronously.** Effect `Config` is for `process.env` only.
- **`eventlog`, `workflow`, `cluster` and `ai` stay out**: they duplicate the run
  history, resume and `packages/llm`. A new unstable family needs a stated exit.
- **`ModelRetryGate` is not a `Schedule`.** It is a circuit breaker across
  fibers. The ±20% capped backoff and the `[1, 2)` one are two contracts.
- **The desktop PTY host stays synchronous**: its resize and dispose calls are.

## Errors

- **Classify once, at the provider boundary. Retry in one loop. Record a run's
  failure once, on its `run.end`. Present it once per host.**
- **Only error kinds with a real producer exist.**
- **The `Symbol.for` marks on errors stay.** `instanceof` fails across bundles.
- **Provider SDK retries stay off.** They hide attempts from the budget.

**Catch budget.** Only these catch; everything else returns typed failures:
host entries, the provider boundary, the tool boundary, the run's end, listener
isolation, cleanup, and reads where absence is a normal answer. A catch anywhere
else is classified under §15 of the review checklist.

## Packages and state

- **App → harness → llm, one way.** The harness names no app plugin. Execution
  and storage ports wait for an embedder that needs them.
- **No registry of `PersistedState` instances**, and no duplicate-key assert:
  sessions legitimately reopen a key.
- **`ExternalRoots` stays a module**, not a service.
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
- **The TUI never takes the alternate screen.**

## Process

- **No merge queue** until combined merges break `main` often enough to cost
  more than one.
- **Journey checks are run by hand, on cheap models only.**
- **Test isolation:** `vmThreads` breaks `instanceof Error`; `resetModules` in
  shared setup reloads the heavy graphs. Both were measured and dropped.
- **Host validation finds a project store with `resolveWorkspaceStoragePath`**,
  never by folder name: two projects can share one.
