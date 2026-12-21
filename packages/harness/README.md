<div align="center">

# Worldline

Worldline is an agent runtime for recursive collective intelligence. An agent writes one script instead of making a hundred tool calls: it starts agents on many models, compares what they find, and reads only the result. Every step is a SQLite row that agents can query and you can fork.

[![npm](https://img.shields.io/npm/v/@texra-ai/worldline?label=%40texra-ai%2Fworldline&color=6F387A&logo=npm&logoColor=white)](https://www.npmjs.com/package/@texra-ai/worldline)
[![Effect](https://img.shields.io/badge/Effect-%5E4.2.1-270939?style=flat)](https://effect.website)
[![Node.js](https://img.shields.io/badge/Node.js-22.22%2B_%7C_24.15%2B-339933?style=flat&logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![SQLite](https://img.shields.io/badge/Store-SQLite-003B57?style=flat&logo=sqlite&logoColor=white)](#durable-invariants)
[![MCP](https://img.shields.io/badge/MCP-2025--11--25-191919?style=flat)](#runtime-reference)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A?style=flat)](./LICENSE.txt)

[Why Worldline](#why-worldline) · [Quick Start](#quick-start) · [At a Glance](#at-a-glance) · [Entry Points](#entry-points-and-examples) · [14 Examples](./example/README.md) · [Invariants](#durable-invariants) · [Spec](./docs/spec.md) · [API](./docs/api/index.md)

</div>

---

> **0.x notice:** Versioned independently from TeXRA. Tested against packed
> tarballs, but APIs and row versions may change before 1.0 ([limits](#current-limits)).

## Why Worldline

Worldline is the embeddable agent runtime powering [TeXRA](https://texra.ai) across VS Code,
Electron Desktop, and the terminal.

| Challenge                                        | How Worldline handles it                                                                                                                                                                           |
| :----------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Crashes waste spend & duplicate side effects** | SQLite records turns, tool results, approval grants and child runs. Pending questions live in memory. See the [recovery design](#durable-invariants).                                              |
| **Graph DSLs break on real workflows**           | With `codemode`, agents write plain JavaScript (`Promise.all`, loops, `try`/`catch`) in a QuickJS worker calling `subagent()`, `self()`, `program()`, and tools. Every call is recorded in SQLite. |
| **Linear history blocks branching**              | Every settled turn records a `forkPoint`. Fork any run (`run.fork`), steer live runs (`followUp.send`), or let agents rewrite their own context (`context`) without losing the transcript.         |
| **Agent loops are hard to test cleanly**         | Native Effect 4: scoped lifetimes, typed tagged errors, zero internal `Effect.runPromise`, and one-line `ModelFetch` swapping for zero-key offline tests.                                          |
| **UI hosts rebuild state from scratch**          | Immutable copy-on-touch `SessionView`, `RunView`, and `TranscriptView` snapshots with browser-safe `./schemas` and `./transcript` entries.                                                         |

## Quick start

Node.js 22.22.2+ (22.x) or 24.15+, ESM only.

```bash
npm install @texra-ai/worldline @texra-ai/llm effect @effect/platform-node @effect/sql-sqlite-node
```

This example asks the model to propose an edit in its reply. The default
`yolo` policy allows commands and edits without a prompt. To review them,
set `approval: 'ask'` and [attach an approval handler](example/04-approvals-and-requests.ts).

```ts
import { Effect, Stream } from 'effect';
import { responseText, Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';

const platform = nodePlatform({ storageDir: './.agent-storage' });

const program = Effect.gen(function* () {
  const session = yield* (yield* Sessions).open(platform.roots);
  const run = yield* session.start({
    label: 'polish',
    system: 'You edit prose for concision. Keep every claim.',
    tools: ['read_file'],
    approval: 'ask',
    instruction: 'Read notes.md and suggest a shorter summary in your reply.',
    model: 'anthropic/claude-sonnet-5-6',
  });
  yield* Stream.runForEach(run.events.pipe(responseText), (text) =>
    Effect.sync(() => process.stdout.write(text)),
  );
  return yield* run.result;
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: { name: 'Example App', id: 'example-app' },
    }),
  ),
);

const result = await Effect.runPromise(program);
console.log(result.outcome);
```

## At a glance

**Fork and resume across processes** (`persistent: true` writes to SQLite):

```ts
const session =
  yield * (yield * Sessions).open(platform.roots, { persistent: true });
const { runId: branchId } =
  yield * session.request({ kind: 'run.fork', runId });
yield *
  session.request({
    kind: 'followUp.send',
    runId: branchId,
    text: 'Try a formal proof.',
  });
const resumed = yield * session.resume(runId);
```

**Multi-agent workflows in plain JavaScript** (`codemode` QuickJS sandbox,
each call recorded; a script a crash cut short settles as outcome unknown, see
[`example/08-crash-and-resume.ts`](./example/08-crash-and-resume.ts)):

```js
const [a, b] = await Promise.all([
  self('Check section 1.', { schema: verdictSchema }),
  self('Check section 2.', { schema: verdictSchema }),
]);
return { verdicts: [a.structured.verdict, b.structured.verdict] };
```

**Typed tools, approvals, and zero-key offline tests** (`defineTool`, `session.attach`, `ModelFetch`):

```ts
const echo = defineTool({
  name: 'echo',
  description: 'Return supplied text.',
  lane: 'parallel',
  schema: Schema.Struct({ text: Schema.String }),
  execute: ({ text }) => Effect.succeed(text),
});

// Swap the HTTP layer in tests (dummy key satisfies route selection):
process.env.ANTHROPIC_API_KEY ??= 'test-key';
Sessions.layer({ platform, plugins: harnessBuiltins, client }).pipe(
  Layer.provideMerge(Layer.succeed(ModelFetch)(scriptedFetch)),
);
```

## Entry points and examples

| Entry                            | Contents                                                                                                                        |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------ |
| `@texra-ai/worldline`            | Core surface (~50 exports): `Sessions`, `Session`, `Run`, `AgentEvent`, `HostInteractions`, `ModelFetch`, tagged errors.        |
| `@texra-ai/worldline/schemas`    | Browser-safe: Effect schemas, read-only `SessionView` / `RunView` / `TranscriptView`, approval policy, error formatters.        |
| `@texra-ai/worldline/transcript` | Browser-safe: `openSessionView` over a transport watch, transcript rows and projections.                                        |
| `@texra-ai/worldline/builtins`   | Built-in plugins: `harnessBuiltins` (`codemode`, `fileOps`, `goal`, `memoryWorkflow`, `multiAgent`, `web`).                     |
| `@texra-ai/worldline/plugins`    | Authoring: `defineTool`, `definePlugin`, `ToolContext`, `Settings`, `WorkspaceFs`, `Secrets`, `executed`, `nullishWithDefault`. |
| `@texra-ai/worldline/node`       | `nodePlatform(options)`, `setLogSink`, `LogSink`, `effectDiagnosticsLayer`.                                                     |
| `@texra-ai/worldline/host`       | Full app host composition (`processLayer`, skills, installed plugins). Consumed by TeXRA; no stability promise.                 |

Explore all **[14 runnable packed-tarball examples](./example/README.md)**
(custom plugins, approvals, `run.fork`, live `SIGKILL` crash recovery,
judge-verified goals, external npm plugins, self-editing context; zero API key
needed):

```bash
corepack pnpm --filter @texra-ai/worldline run example:packed
```

Full API reference: [`docs/api/`](./docs/api/index.md) · Protocol spec: [`docs/spec.md`](./docs/spec.md)

## Durable invariants

A run's next step comes strictly from committed SQLite rows (live stream chunks
are never recovery input). Resumed from any commit point, a run is designed to
hold the following ([`docs/spec.md`](./docs/spec.md)); no suite checks them
today:

| ID     | Guarantee                                                                                                                |
| :----- | :----------------------------------------------------------------------------------------------------------------------- |
| **I1** | Recovery reaches the clean run's outcome: committed answers, tool results, children, and context edits are preserved.    |
| **I2** | A tool call finishes once; committed results are reused and never re-executed.                                           |
| **I3** | A model invocation has at most one committed response.                                                                   |
| **I4** | Approval-gated commands run only after approval; unfinished commands with unknown outcome retry only after human choice. |
| **I5** | A child the crash left unfinished ends with an unknown outcome when its parent resumes; nothing relaunches it.           |
| **I6** | Child result delivery commits atomically with the turn that produced it and is consumed once.                            |
| **I7** | Compaction and fork preserve committed context; forks recover with their registered history.                             |
| **I8** | A stopped run's halt and terminal outcome commit together; recovery cannot continue an acknowledged stop.                |
| **I9** | Disabling a shell approval bypass is acknowledged only after the policy row is durable.                                  |

## Storage failures

<details>
<summary><strong>S1–S6 error contract</strong></summary>

- **S1** `DatabaseOpenFailed`: store does not open. Earlier-build stores are refused unchanged; SQLite-damaged stores are moved aside (`storeMovedAside`) and never read again.
- **S2** A row this build cannot read (a kind it lacks, another version, a shape or blob that does not decode) is skipped with one warning per kind and reason; its run lists, reads and resumes from the rest.
- **S3** `DatabaseReadFailed`: a read that fails (the disk, the store) rejects.
- **S4** `DatabaseWriteFailed`: batch rolls back; inside a run, the run ends regardless of tool/model handling.
- **S5** `DatabaseAggregateClosed`: nothing written; the run stops without retry. A store held by another process fails open with `STORE_HELD_MESSAGE`.
- **S6** `RunChanged`: deletion against a superseded lifetime writes nothing. Store-rule violations (duplicate `run.start`) fail the writer fiber as a defect.

</details>

## Generated files and deletion

<details>
<summary><strong>Store layout (`&lt;namespace&gt;.project-v1.db`), `executions/`, and deletion rules</strong></summary>

Under its storage root, a session owns `<namespace>.project-v1.db` (default
`harness.project-v1.db`; older `<namespace>.db` files stay untouched) and
per-run directories `executions/<runId>/`. Project files are never touched;
corrupt stores (`*.corrupt-<ms>`) are removed only on explicit user deletion
(`deleteStorageInventory` / `texra doctor --prune-storage`).

- `run.delete` commits a `run.removed` marker closing the run and its owned
  descendants before touching disk, then collects it before it answers;
  collection also runs on open (idempotent across processes), removing
  closed directories, rows, and unreferenced blobs, retrying failed removals
  later.
- Only ended background shells left by earlier processes are auto-deleted at
  session open via the same marker.
- Before deleting, the collector resolves the storage root and `executions/`
  (refusing symlinks pointing outside; resolve-then-check).

</details>

## Runtime reference

<details>
<summary><strong>Peer deps, approvals, MCP, memory, logging, and limits</strong></summary>

- **Peers & credentials:** Install `effect`, `@effect/platform-node`,
  `@effect/sql-sqlite-node` (`^4.2.1`), and [`@texra-ai/llm`](../llm/README.md)
  (`^0.3.0`) with matching caret ranges so the host resolves one Effect and one
  `ModelError` instance. Keys come from `process.env` / workspace `.env` (Claude
  Max/Team and ChatGPT Pro/Business include monthly API credits).
- **Services & lifecycle:** Build `Sessions.layer` once per process (a second
  live build opening the same root fails). `sessions.close(roots)` waits for its
  runs within a budget and logs any still live; releasing the layer closes all
  sessions. `RunEnd` is
  `{ outcome, usage?, output: { response, files, structured? }, error? }`
  (`runEndErrorMessage` formats errors). Pre-entry rejections fail with
  `LaunchRefused`, `ToolsRefused`, or `RunFailure`; `resume` fails with
  `ResumeRefused` (`finished`, `unusableCheckpoint`, `pluginUnavailable`,
  `notResumable`).
- **System prompt (`system`):** Sent as written; it is not a template, so
  an expression in it (or in `AGENTS.md`, `MEMORY.md`, a path or a git
  branch) reaches the model as text and never runs.
- **Approvals:** Default policy is `yolo`; narrow with
  `approval: 'ask'` or `Settings.set`. Under `ask`, attach
  `session.attach({ approve })` (a request waits in the process that runs
  its call and is never stored, so one left open when the process exits asks
  again only if its call runs again; questions never auto-answer).
- **Platform (`nodePlatform`):** Reads `<storageDir>/mcp.json` (stdio MCP,
  revision `2025-11-25` only), loads `<storageDir>/AGENTS.md` then `<workspace>/AGENTS.md`,
  exposes writable Markdown memory folders (`MEMORY.md`, first 16,000 chars),
  strips provider keys from shell children, honors `HTTP_PROXY` / `HTTPS_PROXY`
  / `NO_PROXY` (30m stream timeout), and logs via your Effect `Logger` or
  `effectDiagnosticsLayer` and `setLogSink`.

</details>

## Current limits

- **No handler under `ask` denies requests**; questions deny under any
  policy when unanswered. A session no host answers
  refuses a launch whose `runTools` require approval (`ToolsRefused`).
- **Single-cycle by default** unless `interactive: true`.
- **0.x store compatibility:** Row schemas are not frozen before 1.0 (S1–S3).

## License

Licensed under [Apache-2.0](./LICENSE.txt).
