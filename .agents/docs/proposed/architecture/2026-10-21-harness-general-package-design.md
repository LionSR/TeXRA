---
created: 2026-10-21
status: proposed
---

# The harness as a general package: surface first, two structural moves

Baseline: `main` at `08455c8` for the audits, re-checked against `1a553be`. Line
references point into that tree, except the lane 4 re-check, which reads
`6e5b262`. The durable doc is
[`2026-10-02-durable-harness.md`](../../implemented/architecture/2026-10-02-durable-harness.md);
the split doc is
[`2026-10-02-harness-package-split.md`](../../implemented/architecture/2026-10-02-harness-package-split.md).

## Summary

The owner wants `@texra-ai/harness` to be a general package, as usable as
pi-durable, with TeXRA as one app on it. Seven read-only audits of the tree and
a four-design comparison came to one diagnosis: the rooms are right and the
doors are wrong. The ten invariants of the
[core-concepts note](../../implemented/architecture/2026-09-26-core-concepts.md)
hold in the kernel. What lags is the package around it: what its entries export,
how much TeXRA vocabulary it still carries, and a layout that splits one concept
across several directories.

The design keeps the package set and most of the tree. It closes the gaps by
changing the entries, injecting TeXRA's vocabulary as data, and naming two
ports. It adds exactly two structural moves, each buying something a surface
change cannot: one `session/` directory, and a `builtins/` directory that may
import only public entries. In total about 136 files move, about 1,500 import
lines change, one row field is added, and about 3,300 lines and 210 baseline
rows go. No new test file is needed.

## What the audits found

### What holds

- **Every forbidden import edge is zero.** harness→app, harness→host, llm→repo
  and texra→host all measure zero over about 1,400 source files at `08455c8`.
  ESLint, the deep-import baseline and the architecture tests agree with one
  another.
- **The writer core is clean.** There are three commit doors, all on the one
  publisher (`agent/runtime/SessionEvents.ts:224-341`). No app or host file
  writes rows. The loop holds no shadow of the fold. Requests have one answer
  path and runs have one input queue.
- **The crash-point suite** checks I1 to I9 at every commit point, under the
  built-ins and under TeXRA's plugins. pi-durable has no equivalent.

### Behind pi-durable

| Gap                           | Today                                                                                                                                   | pi-durable 1.3.0                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Storage                       | `controllers/session/Database.ts:18` imports `SqliteClient` and builds it at `:241`, `:246`, `:1032`; `:68-69` import the plugin table  | `Storage` port, five backends, `registerStorageConformance` |
| Execution                     | `ChildProcessSpawner` is process-wide (`platform/processRuntime.ts:103`)                                                                | `ExecutionEnv` per conversation, `registerEnvConformance`   |
| Edge                          | Effect only. A follow-up is `session.request({ kind: 'followUp.send' })`, and `run.events.pipe(responseText)` streams the answer's text | `await Harness.open()`, `submission.wait()`, `watchEvents`  |
| Quickstart                    | 30 lines, two directories, four peers (three Effect packages in patch lockstep, and `@texra-ai/llm`)                                    | 12 lines, `MemoryStorage`, no peers                         |
| Spec, examples                | `packages/harness/docs/spec.md`; a ten-step `example/` ladder that CI runs from the packed tarballs                                     | one `docs/spec.md`, 32 numbered examples                    |
| Publication                   | not on npm                                                                                                                              | released 2026-10-01                                         |
| Deferred tools, durable sleep | none                                                                                                                                    | `/tool-search`; `sleeping` with host wake                   |

### Behind our own design

- **Semantic leaks.** The audit counted eleven groups; the largest follow.
  Discipline teams are hardcoded in `shared/schemas/agentPresets.ts:62-145`. The
  settings catalog forces the `texra.` prefix
  (`shared/state/stateSettings.ts:858`), and `texra.` appears on about 100 lines
  across 29 harness files, comments included. TeX tool lookup sits in
  `utils/system/binaryResolver.ts` and the TeX Live and MiKTeX directories in
  `utils/system/platformPaths.ts`; both are exported from `./node`. The base
  system prompt asks for LaTeX math (`agent/prompt/PromptBuilder.ts:32`).
  `SettingHost` lists TeXRA's products (`stateSettings.ts:72`) and sits on
  `WorkspaceRoots` and `ITool`. The 547-line canned validation model lives
  inside the run package. Icon names live in the wire layer.
- **The root entry is a host door.** It has 246 exports by
  `config/api-reports/harness.api.md`: 43 serve only TeXRA's hosts
  (`HostInteractions` with VS Code event names at
  `agent/runtime/runtimePresentationEvents.ts:20-26`, presets,
  `WorkspaceAgentsController`, `decideRunModel`) and 37 are internal plumbing
  (`setLogSink`, `withForkFailureReporting`, path helpers).
- **The plugin contract does not cover TeXRA's own plugins.** More than half of
  the 95 files in `packages/texra/src/tools` (55 to 58, depending on the alias
  set counted) import harness internals. `ALWAYS_AVAILABLE`, `ToolFact`,
  `PermissionPayload`, `ToolCard` and `Continuation` are not public. Built-ins
  get `Runs | RunCall | ScriptCalls | IssuingScript` through an unexported
  `defineBuiltinPlugin` (`tools/plugins.ts:182`). The continuation takes the
  internal `SessionHandle` (`tools/toolTable.ts:118-129`).
- **The layout hides the lifetimes.** The session plane lives in three
  directories (tags and folds in `shared/session`, SQLite layers in
  `controllers/session`, session-lifetime layers in `agent/runtime`), with six
  same-basename pairs. Plugins live in four homes and storage in four. The
  lowest layer imports upward (`platform/processRuntime.ts:27-42`), and the
  foundation directories cycle (`shared↔utils`, `common↔utils`).
- **Writers: no near-miss survived the re-check.** The audits listed five
  (activate's cancels, tool-card producers, grants derivations, `run.config`
  shapes, `followup.consumed` drafts). Re-checked at `6e5b262`, none is a
  defect. The one missing guard, `transcriptUpdate.ts`'s switch with no
  `satisfies never`, is lane 4 (done, #14211).
- **The row-version freeze is unarmed until a release.** Its check returns early
  while `config/storage/frozen/` does not exist
  (`src/test-kernel/schemas/rowVersions.vitest.ts:104`). That is by design:
  `npm run storage:freeze` is a `releasing` step, so the first release that
  promises its rows writes the watermark.
- **Hosts.** `desktopHostRequests.ts` and `extensionHostRequests.ts` share about
  400 lines of the same composition: 125 lines are byte-identical, and the rest
  make the same calls with host-specific ports. Three hosts repeat the
  agent-directories layer and the service reach. In total about 1,400 lines can
  go. (Lane 7 has since landed: one request body, one agent-directories
  layer.) The CLI TUI synthesizes transcript rows with `Date.now()`
  (`packages/cli/src/chat/tui/state/transcript.ts:78`).
- **llm.** The package is pure as claimed, except for TeXRA branding in five
  places (`originator: 'texra'`, `X-Title: 'TeXRA.ai'`, OAuth referrers). Twelve
  Zod `.catch` calls silently default OAuth token lifetimes.

## How the design was chosen

Four designs were written independently from the same evidence, each from a
different philosophy, and an adversarial judge scored them, spot-checking claims
against the tree:

| Design                 | Idea                                                         | Churn                                       | Score /40 |
| ---------------------- | ------------------------------------------------------------ | ------------------------------------------- | --------- |
| kernel and ports       | the smallest kernel, six ports, every built-in a plugin      | ~300 files                                  | 31        |
| three packages         | `@texra-ai/history`, `harness`, `host`; root aliases deleted | ~300 files plus app and test-kernel imports | 31        |
| minimal move (control) | entries, data injection and ports, with no regroup           | 28 files                                    | 30        |
| lifetime mirror        | the tree mirrors process ⊃ session ⊃ run ⊃ step ⊃ call       | ~410 files                                  | 28        |

The two restructures beat the control by one point, at ten times its churn. All
four agreed on the substance: a root of about 30 names, a public authoring
closure, methods on `Run`, a neutral host port, vocabulary as data, Storage as
an Effect `SqlClient`, the execution pair as a port, conformance from the
existing suites, the writer fixes (re-checked below: none remains) and the
freeze. This design is the control plus the two moves that buy what the control
cannot.

## The design

### Concepts

The thirteen nouns of the core-concepts note keep their owners. The process
owner is `processLayer` in `effect/processLayer.ts`, which stays there (the 1.0 PRD's layout recommendation A keeps the ten directories). The
foundation order the code follows is declared in `packages/harness/AGENTS.md`
("Layer order"):
`logger < utils < shared < common < platform < …`, with `controllers` and `effect`
on top. At `c78e9f9` (2026-11-17) no check holds that order: the edge ratchet
(`subsystemEdgeRatchet.vitest.ts`) is gone with the other architecture tests.

### Layout

| Target      | From                                                                                                                                                                                                | Files |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `sdk/`      | `effect/`, the entry files, `platform/processRuntime.ts`                                                                                                                                            | ~16   |
| `session/`  | `controllers/session`, `shared/session`, and the session-lifetime files in `agent/runtime` (`SessionEvents`, `RunHistory`, `SessionHandle`, `runRegistry`, `runs`, `FollowUps`, `HostInteractions`) | ~49   |
| `agent/`    | the rest of `agent/` (run ⊃ step ⊃ call)                                                                                                                                                            | ~105  |
| `tools/`    | the engine: `plugins`, `toolTable`, `liveTools`, `catalogEntries`, probes, approval, MCP, the `script` door and the delegation launch                                                               | ~25   |
| `builtins/` | every other built-in tool, importing only `@texra-ai/harness/*`                                                                                                                                     | ~53   |
| `shared/`   | schemas (a named manifest), transcript, runs, tools, state, config                                                                                                                                  | ~86   |
| `platform/` | ports, `logger/`, `eventBus/`, `types/`                                                                                                                                                             | 22    |

The 1.0 PRD's layout comparison (2026-10-30) keeps the ten directories: no `sdk/` and no `session/` for 1.0, and `builtins/` waits for a named embedder. The six pairs resolve as follows: `database`/`Database` become a log and a
store; `sessionEvents`/`SessionEvents` become an inbox and a publisher;
`runHistory`/`RunHistory` merge into one file; each `sessionInputs` and
`sessionView` pair splits into a fold and its layer; `WorkspaceRoots` merges
into one file.

Within `session/`, the storage half (row schemas and codec, versions, folds,
publisher, store) is a lint zone that imports nothing above it and passes its
own browser-safety check. It can become `@texra-ai/history` by a rename when a
second embedder appears, without a redesign.

Leaving the harness: presets, teams, icons and quota routes
move to `packages/texra/src/host/`, and the canned validation model moves to
`packages/cli`. Harness-internal aliases are declared only for the harness build
and the test kernel, so a deep import from the app or a host fails to compile.
`@common/webview` leaves the harness alias family (done: the alias is gone and
the two extension providers import `BundledViewContentProvider` relatively).

### Ports

| Port      | Contract                                                                                                                                                                                                                                                            | Default (`./node`)                  | Conformance (internal suites)                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Storage   | Deferred past 1.0 (re-check below): `openStore` is bound to a file, so a client from context cannot replace it                                                                                                                                                      | the Node SQLite file                | the golden store and crash suites as they are                                                         |
| Execution | the existing `FileSystem \| ChildProcessSpawner` pair, named on `AgentPlatform`; the settings reads in `utils/system/execUtils.ts` become arguments                                                                                                                 | the Node pair                       | the crash suite's command and file cases                                                              |
| Clock     | Effect `Clock`, `sleep` and `Schedule` only (R8); a timed wake is a follow-up held until its time (`followup.queued` gains `notBefore`), not a `run.position` field (re-check below); one scoped `Effect.sleep` per session to the earliest `notBefore` in the view | Effect's default                    | queue a timed follow-up, advance `TestClock`, assert the turn; then close, reopen, advance, assert it |
| Host      | `SessionHost`; its presentation keys are `requestShowInstruction` and `requestShowError` (`agentNotFound` is gone, and `openFile` went with its last emitter, 2026-12-01)                                                                                           | no-op                               | none; it decides no recorded fact                                                                     |
| Settings  | `settingsCatalog(rows, { namespace })`, prefixed at the store boundary, so stored keys are unchanged and nothing migrates                                                                                                                                           | `'harness'`; TeXRA passes `'texra'` | the existing catalog suites                                                                           |

The durable doc dropped "a storage contract suite parameterised by backend".
This design parameterises the suite by client of one dialect, not by backend,
and adds no new assertions. The suites stay in `src/test-kernel/`. A `./testing`
export of them waits for a named external consumer, as the durable doc rules
("Conformance").

### Public surface

The root entry holds what only an embedder needs, about 30 names:
`Sessions`, `Session`, `Run`, `StartInput`, `ResumeInput`, `OpenOptions`,
`SessionHost`, `ApprovalHandler`, `Outcome`, `AgentEvent`, `WorkspaceRoots`,
`AgentPlatform` and `defineTool`, plus the session's errors (`RunFailure`,
`ResumeRefused`, `PluginsRefused`, `LaunchRefused`, `ToolsRefused`,
`LaunchError`, `SessionOpenError`). A name lives on one entry: the request
vocabulary and the view types (`RuntimeRequest`, `RequestDecision`,
`PendingRequest`, `RunId`, the request errors) on `./schemas`, which a
browser surface can import, and `Plugin` on `./plugins` (round 3, Q6).

`Run` gains `text: Stream<string>`, `followUp`, `stop`, `decide` and
`transcript`, all thin methods over the existing request unions.

Superseded (2026-10-28, [Harness 1.0 release PRD](./2026-10-28-harness-1-release-prd.md)):
the PRD rejects methods on `Run` or `Session` that only forward to
`session.request`, which stays the one door; `Run` keeps `result` and the
view. The paragraph above records the option, not the plan.

The subpaths are: `./schemas` (a named manifest with storage and view sections,
and no `texra.*` constant), `./plugins` (the whole authoring closure), `./node`,
`./host` (host composition only), and `./promise`, refused for 1.0 (see
the note below).

```ts
import { Effect, Stream } from 'effect';
import { responseText, Sessions } from '@texra-ai/harness';
import { nodePlatform } from '@texra-ai/harness/node';
import { harnessBuiltins } from '@texra-ai/harness/plugins';
const platform = nodePlatform({
  agentsDir: './agents',
  storageDir: './.store',
});
const program = Effect.gen(function* () {
  const session = yield* (yield* Sessions).open(platform.roots, {
    persistent: true,
  });
  const run = yield* session.start({
    agent: 'polish',
    instruction: 'Tighten notes.md.',
  });
  yield* Stream.runForEach(run.events.pipe(responseText), (t) =>
    Effect.sync(() => process.stdout.write(t)),
  );
  return yield* run.result;
}).pipe(
  Effect.scoped,
  Effect.provide(Sessions.layer({ platform, plugins: harnessBuiltins })),
);
await Effect.runPromise(program);
```

The Promise entry argues against the 2026-09-21 ruling (rulings ledger, "The
agent SDK's public surface is Effect") and the owner's 2026-10-06 decision on
#13723 ("./promise: no implementation for now"). It is one named SDK entry file
of 60 to 120 lines, holding one `ManagedRuntime` and no logic. It is added to
the `Effect.run*` entry allowlist and recorded in `refuted-candidates`. If the
ruling holds, the file is deleted and nothing else changes.

Superseded: the 2026-09-21 ruling holds (rulings ledger, "The agent SDK's
public surface is Effect") and the 2026-10-06 decision on item 8 of the tracking issue #13723
("./promise ... no implementation for now") stands
([harness package split](../../implemented/architecture/2026-10-02-harness-package-split.md),
"There is no Promise API"); `./promise` is not built for 1.0; the subpath list above and lane 8 of the
lanes table below keep it as the refused option.

### Plugin contract

- The fields stay as they are. `availability` becomes optional, and
  `ALWAYS_AVAILABLE` is exported.
- The block reader is public (`agentBlockOf` in `./plugins`), so TeXRA's documents plugin is written
  the way an embedder's would be.
- `defineBuiltinPlugin` is deleted: every built-in is a `definePlugin` value
  on the one tool contract, `ITool<Error, PluginToolServices>`, and the
  engine tools stay in `tools/`, reading the session's runs off the engine
  door (`RunCallShape.session`, the session's services). A `builtins/` directory behind a lint fence
  waits for a named embedder that cannot write a built-in on the public
  surface; the app's own count is already zero
  ([the tool layer](../../implemented/architecture/2026-11-01-tool-layer-one-catalog-one-step.md),
  decision 4).
- `defineTool({ deferred: true })` builds on codemode's existing discovery.
- The request kinds are closed (ledger D11): a plugin opens no request of its
  own. The generic `plugin` case went with the external inquiry, its one
  user, on 2026-11-19; every request blocks the call that opened it
  (`packages/harness/src/shared/schemas/request.ts`).

## Deletion ledger

| What goes                                         | Count                                                                   |
| ------------------------------------------------- | ----------------------------------------------------------------------- |
| Root exports                                      | 246 → 47 (what public signatures need)                                  |
| `export *` in `shared/schemas/index.ts`           | kept (re-check below)                                                   |
| `harness-deep-import-baseline.json` and its suite | gone at `c78e9f9` with every ratchet baseline; the rule is a convention |
| `architecture-edges` rows                         | 67 → ~45, harness only; at `c78e9f9` no edge baseline exists            |
| `forgotten-exports` rows                          | 277 → 0, held at zero with no baseline file                             |
| Same-basename pairs                               | 6 → 0                                                                   |
| TeXRA code leaving the harness                    | ~1,650 lines                                                            |
| Duplicated host code                              | ~1,400 lines                                                            |
| OAuth `.catch` in llm                             | 12 → 0 (done)                                                           |

## Lanes

Each lane leaves `npm run gate` and `test:pure` green. The only row change is
the timed follow-up's `notBefore`, in lane 5, which the 1.0 PRD left out of the
format batch (decided 2026-10-30): a `remind` tool adds it as
`followup.queued` v+1.

| #   | Lane                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Effort | Files moved |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ | ----------- |
| 1   | Doors: done. The root holds what public signatures need (47 names), and `./host`, the `./schemas` manifest and the `./plugins` closure are done: no signature on the root, `./node`, `./schemas` or `./transcript` names a type only `./host` exports, and on `./plugins` only the requirement unions `RunServices` and `PlatformServices` do (second re-check below); alias scoping is the `HARNESS_INTERNALS` import zone in `oxlint.config.mts`, over every other package's sources, suites, scripts and tooling, with the two CLI validator harnesses as its named exemption (re-check below). `effect/` keeps its name and `Run` gains no forwarding methods (1.0 PRD)              | L      | 8           |
| 2   | Foundation order, done another way: `logger/` and `types/` stay layer 1 of the harness AGENTS.md layer order, there is no `eventBus/`, and the run-storage leaves went to `common/storage/` (#14550); the `@common/webview` alias removed (done, #14682)                                                                                                                                                                                                                                                                                                                                                                                                                                 | M      | 11          |
| 2b  | Session merge, with the history lint zone: not for 1.0 (the release PRD's layout comparison: a `session/` directory removes no layer edge)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | M      | ~55         |
| 3   | Vocabulary as data: done (#14364, #14369); the llm branding is one `ClientIdentity` (`@texra-ai/llm/node`) the app supplies at composition (`Secrets.layer`, `Secrets.announcing`, `Composition.client`), with no default in llm: the xAI referrer, the ChatGPT agent name and the Responses tool namespace (`toolNamespace`, from `BindSpec.client`). TeXRA's is `TEXRA_CLIENT` (`packages/texra/src/controllers/texraProcessLayer.ts`)                                                                                                                                                                                                                                                 | M      | 9           |
| 4   | Done (#14211): `satisfies never` after `transcriptUpdate.ts`'s `record` switch; the writer items closed on re-check (below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | —      | 0           |
| 4b  | Built-ins fence, measured and redesigned as one tool contract in [the tool layer note](../../implemented/architecture/2026-11-01-tool-layer-one-catalog-one-step.md) (the fence itself is its decision 4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | S      | 0           |
| 5   | The timed follow-up with its first consumer tool (not in the 1.0 format batch, decided 2026-10-30); `defineTool({ deferred: true })` when tool counts need it; the storage port only for a named second driver                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | M      | 0           |
| 6   | Freeze: `storage:freeze` at the first release (a `releasing` step, not a lane)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | S      | 0           |
| 7   | Host dedup, done: the GUI hosts answer through one request body over `SharedHostCommandBindings` (`packages/texra/src/controllers/session/openGuiWindow.ts`), and each binds only its native verb (the launcher picker, a link's rejection and the install-guide link moved into the body, 2026-11-19); the three hosts pass facts to `texraProcessLayer` (`packages/texra/src/controllers/texraProcessLayer.ts`), which builds the agent-directories layer once, so `processLayer` keeps taking a layer, a port for `Sessions.layer` and the test kernel. Left: the export format choices, one table over two native dialogs. The CLI notices through `LocalSession.emit` are not built | L      | 0           |
| 8   | `./promise`: not built; the 2026-09-21 ruling holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | S      | 0           |
| 9   | Publish (the owner's `releasing` step); `docs/spec.md` and the numbered examples ladder are done (`packages/harness/docs/spec.md`, `packages/harness/example/`); the 2026-12-03 pass checked the README, spec, ladder README and `docs/api/` guides against `config/api-reports/` and fixed what had gone stale (`run.files`, `fileList` rows, `MemoryStore`, `requireRun`, `guard`, plugin aggregates, `pluginTrust`, `cap`, what a close writes)                                                                                                                                                                                                                                       | M      | 0           |

### Lane 4 re-check (2026-10-21, at `6e5b262`)

Before lane 4 started, each item was read against the tree. None of the writer
items needs code; one guard does:

- **activate's cancels** (`agent/runtime/RunHistory.ts`, `activate`) are written
  in the claim's transaction, for exactly the requests the fold shows open and
  undecided (`unboundRequests`). `decisionRow`
  (`agent/runtime/requestPolicy.ts`) exists to settle a race between two
  answering surfaces; routing activation through it would add one read per
  request and close no race. `decide` is the one writer of a surface's answer;
  activation answers for a process that exited.
- **Card producers: one per run.** Deleting `agent/trace/toolUseHelpers.ts`
  moved its emission into `TraceEmitter.openToolCard`
  (`agent/trace/TraceEmitter.ts:139`). Its callers are the agent-CLI tools
  (`packages/texra/src/tools/claudeAgent.ts`, `codex.ts`,
  `claudeAgentBackgroundTasks.ts`), and they write on the trace of the child run
  that `launchAgentCliSession` registers through `ChildRuns.launchProcess`
  (`packages/texra/src/tools/agentCliShared.ts`), a run "outside the normal run
  loop", after the launching call's card has closed. A loop run's cards are the
  loop's; a process run's are `openToolCard`'s; no run has two writers. Moving
  them to `stream.chunk` on the launching card would drop them.
- **Grants**: `grantsKept`, `inheritedGrants` (`shared/approvalBypassKind.ts`)
  and `delegatedChildGrants` (`tools/delegation/subagentRun.ts`) are three rules (kept
  after a detach, inherited, a delegated child's birth grants), not one rule
  three times. `grantsKeptFromRows` already delegates to `grantsKept`.
- **`run.config`**: its three producers (registration, activation, and the
  loop's `configRow`, called from the loop, model switch and fork) differ on
  purpose: the binding exists only once the loop binds, and activation writes
  only a changed configuration.
- **`followup.consumed`**: the copies are three-line literals over different
  inputs (follow-up records, ids, filtered controls); one builder saves nothing.
- **`satisfies never`**: `applySessionFacts` in `sessionViewUpdate.ts` is partial by
  design (the run arm takes the rest) and stays so. `transcriptUpdate.ts`'s
  `record` switch covers all ten transcript event kinds today but has no
  `satisfies never`, so a new kind would compile and vanish from a durable fold.
  Lane 4 is that guard.
- **Cross-protocol switches**: `admitSwitch`
  (`agent/runtime/modelAccess/routeDecision.ts`) already refuses them
  (`DIFFERENT_FORMAT`). It compares backends, not protocols, which is stricter
  on purpose: a run keeps its backend (`shared/schemas/runFacts.ts`,
  `ModelBackendSchema`), and a stored Responses history replays its reasoning's
  `encrypted_content` (`packages/llm/src/api/openaiResponsesLower.ts`), which
  only the vendor that issued it accepts. Its refusal text says "conversation
  format" for both cases.

A timed wake (now the timed follow-up, see the 2026-10-28 re-check) and
`deferred` are features, not fixes, and move to lane 5.

### Re-check (2026-10-28, at `5d6fd81`)

A measured comparison against pi-durable 1.4.0 and DeepSeek Harness 0.2.2
re-read the surface and the ports. Where it changes this design:

- **Lane 1, the doors.** The root entry is 48 names (#14337) and no app or host
  `src/` file imports a harness internal. Five tooling and test files outside
  `src/` still do (`packages/cli/scripts/{tui-harness.tsx,service-host-harness.ts}`,
  `packages/desktop/design-harness/scenes/{desktop,extension}.ts`,
  `packages/desktop/tests/e2e/sessionLifecycle.spec.ts`); those that import
  `@shared/schemas` reach the internal barrel through the alias. `./schemas` is
  already a named list in `schemas.ts`; the 46 `export *` lines are that
  internal barrel, `shared/schemas/index.ts`, which no app or host `src/` file
  reaches. Naming its 367 exports, or importing leaves instead, adds about 519
  import lines, so the barrel stays. Of the 487 names on `./host` and
  `./schemas`, 114 have no consumer outside the harness, but the
  forgotten-exports rule keeps 108 of them because a consumed signature names
  them; #14371 removed five of the six that were free. Shrinking further means
  narrowing the root signatures (the run-lifecycle work in the 1.0 PRD) or
  moving app vocabulary: the team launch code moved to
  `packages/texra/src/agent/teams/teamLaunch.ts` (16 `./host` names freed) and the
  picker wire types to `packages/texra/src/shared/pickerOptions.ts` (7
  `./schemas` names freed, `ModelAvailabilityKindSchema` added).
- **Lane 3, vocabulary.** #14364 made the namespace data and moved the
  presets, the LaTeX prompt, the TeX paths and the validation model to the app.
  #14369 replaces `ITool.unavailableHosts` with the host-capability check and
  deletes the code-mode `WeakSet`. `SettingHost` is gone from
  `WorkspaceRoots`, `SettingsStores` and the probes: the app reads a host's
  capabilities instead, and the setup probe its `SetupHost`.
  `defineBuiltinPlugin` went with lane 4b's one tool contract: the built-ins
  read the session's runs off the engine door, `RunCallShape.session` (#14546).
- **Lane 5, the clock.** A `run.position.wakeAt` field fits poorly: the loop
  rewrites positions at every boundary, so a user message drops the timer
  unless the loop restates it; a wake still needs input the parked run can
  read; only the loop writes positions, so a tool cannot set one; and the
  open-time scan in `tools/interruptedTasks.ts` does not run headless or in the
  SDK. A follow-up held until `notBefore` uses the existing inbox, wake and
  claim paths, and the view already lists every queued follow-up. It is a
  feature (about +105 lines with a first `remind` tool) and only its row field
  is cheaper before the freeze.
- **Lane 5, storage.** `openStore` moves a damaged file aside by rename and
  reconnects, so a ready-made `SqlClient` cannot stand in for it. A port would move about 40
  lines and add about 20, and the crash suite writes files directly, so it gains
  nothing from a client parameter. Browser and edge targets need more than a
  client (WAL, `data_version` polling, process-identity liveness,
  `BEGIN IMMEDIATE`). The 1.0 PRD excludes several backends; revisit on a named
  second driver.
- **Lane 5, deferred tools.** `OfferedTool.sent`, the script-only dispatch path
  and `searchTools` already exist; marking a tool deferred is about seven lines
  and changes no row, so it can follow the freeze.

### Re-check (2026-11-19): the doors closed

Lane 1's five tooling and test files, and a sixth the 2026-10-28 list missed
(`packages/texra/test/tools/RoundDirOwnership.vitest.ts`), import from the
public entries where those serve the name. Two files still need what no
entry serves, by design: `packages/cli/scripts/tui-harness.tsx` seeds a
session's rows through its owners (`SessionLog`, `RunHistory`,
`RunRegistry`, `SessionOwner`), and
`packages/cli/scripts/service-host-harness.ts` opens the global store with
`globalDatabaseLayer` outside a process runtime. Exporting either for one
tool grows the surface the 1.0 PRD shrinks, and moving the TUI harness into
`src/test-kernel/` fails because the repository root cannot resolve `ink` or
`react`. So the lint zone names them as its exemption. Repo-root
`src/test-kernel/` (the suites that compose several packages) and
`scripts/fixtures/sessionDatabase.ts` (the desktop e2e fixture bundle) reach
internals and stay outside the zone.

### Re-check (2026-11-19): signatures and the host door

`./host` says an embedder needs none of it, and 37 names contradicted that:
a signature on another entry named a type that only `./host` exported. The
package's own examples imported `ExportNode` from `./host` to type what
`records(runId).readConversation` answers, and TeXRA's plugins imported
`StateReadFailed`, `ConfigProvider` and `GlobalValues` from it. Each moved
to the entry whose signatures name it, with no rename:

- `./schemas` (4): `ExportNode`, `ExportNodeSchema`, `TraceRow`,
  `AggregateId`.
- the root (12): `HostInteractions` and `Notices` with the presentation
  events, payloads and options they name, `AgentDirectoriesPort` and
  `AgentDirectoriesFailed`, `HostSkillOptions` and `SkillSourceOptions`,
  `SessionCloseReport`. `DatabaseWriteFailed` joins them beside its two
  siblings, though no root signature names it: `GlobalDatabase` on `./node`
  and `CellError` on `./plugins` do. The root is 35 → 47 names.
- `./plugins` (21): the config and state store ports with their failures,
  `RootedFileSystem` and `GlobalStorageFs`, the app-signal types, `AppState`,
  `GlobalValues`, `StateStores`, `ToolCatalog` and what they name.
  `./host` is 164 → 127 names.

Left on `./host` by design: `RunServices` and `PlatformServices`, the
requirement unions on `PluginToolServices` and `ProcessTurn`. They list the
services a host process serves (`AgentCatalog`, `ToolAvailability`,
`UsageLog`, …); a plugin passes them through and names no member.

No type a public signature names is missing from every entry: the three the
check reported (`JsonRecord`, `RunToolCall`, `RegionSettingRow`) appear only
inside a body or a `satisfies`. Of the 168 exports with no importer outside
the harness, none is free to delete: each is named by another export's
signature, or is the result, the failure or a field type of one (the ten
the check could not link by name, such as `MachineGitResult` and
`AttachedMemoryMiss`, were read by hand).

Open, for the owner:

- TeXRA's plugins (`packages/texra/src/tools`) still import twelve helpers
  from `./host` in 24 places: the `FileLocation` builders, `withPerKeyLane`,
  `withFileWriteLane`, the path predicates, `buildDiffHunks`,
  `readModelOptions`, `AgentDirectories`, `isModuleNotFoundError`. Either
  they are authoring surface and move to `./plugins`, or the plugins stop
  using them. Landed 2026-11-20 (#15120); recounted on 2026-11-26 below.
- The MCP client tells every server its name is `texra`
  (`tools/mcp/mcpServer.ts`, `clientInfo`). The app's `ClientIdentity`
  reaches only the model providers; sending it here adds
  `SubscriptionAccounts` to what the tool catalog's layer requires.
  Landed 2026-11-19 (#15106): `clientInfo.name` is
  `(yield* SubscriptionAccounts).client.id`, the app's identity passed as
  data.
- Names an embedder's users see that carry the app's word: the store file
  `texra.db`, the `TEXRA_APPROVAL_POLICY` and `TEXRA_SKILL_DIR` variables,
  and "Another TeXRA process holds this project". Landed 2026-11-21: the
  store file and the two variables derive from the settings catalog's
  namespace (`AppNamespace`, `utils/system/appNamespace.ts`, served by the
  process layer and exported from `./node`); the message lost the product
  name on 2026-11-20.

### The built-ins leave `./plugins` (2026-11-21)

`./plugins` held two things with different readers: what a tool or plugin is
written with, and the harness's own plugins an embedder lists in
`Sessions.layer`. Ruled on 2026-11-19 to split before the first publish,
after comparing two designs:

|                                     | (a) built-ins move to `./builtins`         | (b) authoring moves to a new entry                  |
| ----------------------------------- | ------------------------------------------ | --------------------------------------------------- |
| A plugin author imports             | `./plugins`, as today                      | a new name; `./plugins` no longer means "write one" |
| An embedder imports                 | `harnessBuiltins` from `./builtins`        | `./plugins`, as today                               |
| Files that change their import      | 20 (15 of them the package's own examples) | 294                                                 |
| A native plugin's `harness.plugins` | the authoring surface under its own name   | renamed, or a name that no longer matches its entry |
| What the authoring entry loads      | 998 kB of the built package (was 3.6 MB)   | the same, under the other name                      |

(a) is taken. The names agree with what each holds (a plugin is written
with `./plugins`; `harnessBuiltins` comes from `./builtins`), the entry a
native plugin is handed keeps its name, and fifteen times fewer files move.
The weight is the same either way: the built-in tools (the shell, the web
fetcher, the script sandbox and its worker) are 2.6 MB that only the entry
listing them loads, so a plugin package's tests no longer load them.

`./builtins` exports nine names: `harnessBuiltins`, `codemode`, `fileOps`,
`goal`, `memoryWorkflow`, `multiAgent`, `web`, `AGENT_TOOL_NAME` (the
`multiAgent` plugin's tool name) and `WriteFilter` (the option `fileOps`
takes). `./plugins` is 154 names and imports none of them, so a native
plugin (`NativePluginHost.plugins`) is no longer handed the built-ins to
list again. No name was renamed and nothing is re-exported from the old
entry.

### Re-check (2026-11-26, at `7538e2e`): every name, its importers

Measured with the TypeScript compiler over the nine entries, as the
2026-11-19 re-check did: for each name, the files outside its own package's
`src/` that import it (app, hosts, llm, the examples, scripts,
`src/test-kernel/` and the packages' `test/`), and whether another public
export names it, in its declaration or in the resolved type the docgen
report prints (so a field or result type counts as named, as
`McpServerConfig` is by `readMcpConfig`'s result). A name nobody imports
and no live name names is free.

| Entry                | Names     | Imported by nobody | Free |
| -------------------- | --------- | ------------------ | ---- |
| root                 | 45        | 13                 | 0    |
| `./schemas`          | 299 → 291 | 45                 | 7    |
| `./transcript`       | 73 → 72   | 20                 | 1    |
| `./plugins`          | 153 → 148 | 55                 | 6    |
| `./builtins`         | 9         | 0                  | 0    |
| `./host`             | 91 → 92   | 26                 | 0    |
| `./node`             | 65 → 64   | 4                  | 1    |
| `@texra-ai/llm`      | 103 → 100 | 12                 | 3    |
| `@texra-ai/llm/node` | 23        | 4                  | 0    |

Every root name nobody imports is named by a root signature (`Sessions`,
`Session`, `LocalSession`, `Notices`); so is every such `./host` name, by a
`./host` signature, and every such llm name, by an llm or harness one.

Landed, one commit per entry, no name renamed:

- `./host`: `MODEL_SELECTION_KEY` goes; its one importer was the TUI
  fixture script, a lint exemption that already reads the session's
  internals. `HookEvent` and `NormalizedUsage` arrive from `./schemas`:
  nobody imports them, and only `./host` signatures (`ConfiguredHook`,
  `helperCall`) name them.
- `./schemas`: `QueuedFollowUp`, `AgentProposal`, `ContextManagementData`
  and `ResumeRefusal` (each read only inside the harness;
  `ResumeRefusalSchema` stays, since `ResumeRefused` names it),
  `WorkspaceFileLocation` (a case of `FileLocation` nothing reads; its
  alias is deleted) and `toJsonValue` (the fixture script imports it from
  its module).
- `./transcript`: `mcpServerOfToolName`, read only inside the harness.
- `./plugins`: `buildFileAttachment`, `BuildFileAttachmentOptions` and
  `ToolFileAttachment` (the Read tool's own), `MEMORY_INDEX` (now
  file-local in the memory layout) and `makeJsonRpcConnection` (its one
  outside importer was the harness's own test, which imports its module;
  `connectJsonRpcProcess` stays the plugins' JSON-RPC door).
- `./node`: `MachineGitResult`, file-local in `git.ts`; `machineGit`
  answers its own inferred result.
- `@texra-ai/llm`: `findModelProviderPlugin`, `MODEL_PROVIDER_PLUGINS` and
  `ModelProviderPlugin`, read only inside llm; the list and its row type
  are file-local in `providerPlugins.ts`.

Each branch of #15216, #15229 and #15230 still merges with this one
without a hand-resolved conflict (`git merge-tree`); the generated reports
are rewritten by `npm run docgen` after a merge.

Free, and left for a later run:

- `ExternalFileLocation` (`./schemas`): its line sits beside
  `FileListEntry`, which #15229 removes, so both removals conflict; it
  goes once #15229 merges. `LoadedMediaMetadata` is #15229's own.
- `NativeEntryModule` and `NativePluginHost` (`./plugins`) stay: a
  third-party `harness.mjs` is written against them, and its importers
  live outside this repository.
- `DEFAULT_MODEL_CAPABILITIES` (`@texra-ai/llm`) stays though only tests
  import it: it is part of the llm-zoo catalog the entry re-exports so a
  consumer declares one dependency, and the harness and root suites cannot
  resolve `llm-zoo` themselves.
- `PlanQuotaFailure` stays on `./schemas` though only `./host`'s
  `PlanQuota` names it: its schema is there, and the app imports that
  schema in browser-safe code.

The twelve helpers: TeXRA's plugins import nothing from `./host` (zero
files under `packages/texra/src/tools` or the bundled plugin resources).
#15120 moved what they still use to the entry it belongs on, and the rest
went with the code: the `FileLocation` builders (a location is written as
its literal, #15142), `isModuleNotFoundError` (the agent CLI's own,
`vendorPackages.ts`); `AgentDirectories` is on no entry. Of the moved ones, `withPerKeyLane`
(`./plugins`) keeps two plugin importers after #15230 (the Lean server),
`isPathWithin` (`./node`) one (`OpenPdfTool.ts`), and `buildDiffHunks`,
`withFileWriteLane`, `isStrictlyWithin` and `toPosixPath` lose their last
plugin importer to #15229 and #15230 but keep app or host importers;
`readModelOptions` has no plugin importer and stays on `./host` for the CLI
and the app's model picker.

Freed when #15229 and #15230 land (their last importer is a file they
delete; the PRs leave the export): on `./schemas`, `ToolFact`,
`causeChain`, `formatWallTime`, `previewLabel`, `DiffStats`,
`DiffStatsSchema`, `fileLocationShortDisplayPath`, `McpToolOutput`,
`runStorageFilePath`; on `./transcript`, `buildMcpToolName`; on
`./plugins`, `formatToolOutput`, `buildApprovalRejectedResult`,
`unifiedDiffText`, `EditRecord`, `parseWorkingDirectory`, `noLaterTurn`,
`sourceLocationUnder`, `jitteredExponentialBackoffMs`, `isTransportReason`;
on `./node`, `isStrictlyWithin`, `toPosixPath`, `createSymlink`; on
`@texra-ai/llm`, `resolveCredential`, `codexBackendModelId`,
`DEFAULT_EFFORT`. With `ExternalFileLocation` that is 26 names the next
run over these entries removes after both PRs merge (`./plugins` 148 → 139
and `./schemas` 291 → 281, beyond the names the PRs remove themselves).

Landed on the evening of 2026-11-26, after #15229 merged and with #15230
still open, re-measured with the same script at `05c476a`: nineteen names,
one `refactor!:` commit per entry. `./schemas` (287 → 279): `ToolFact`
(read only inside the harness), `ExternalFileLocation` (its alias deleted;
the schema stays a case of `FileLocation`), and `DiffStats`,
`DiffStatsSchema`, `fileLocationShortDisplayPath`, `runStorageFilePath`,
`fileLocationAddressPath` and `AgentConfigInput`, the last two not in the
list above (their last reader was a file #15229 deleted), each deleted with
its definition. `./plugins` (146 → 138): `formatToolOutput`,
`buildApprovalRejectedResult`, `unifiedDiffText`, `parseWorkingDirectory`,
`sourceLocationUnder` and `jitteredExponentialBackoffMs` keep their harness
callers; `isTransportReason` is file-local in `tools/timeouts.ts`; the
`EditRecord` alias is deleted. `./node` (62 → 60): `toPosixPath`, and
`createSymlink`, deleted with its errno table. `@texra-ai/llm` (101 → 100):
`resolveCredential`, called only by llm's API-key providers.
`LoadedMediaMetadata` went with #15229. The nine whose last importer is a
file #15230 deletes stay until it merges: `causeChain`, `formatWallTime`,
`previewLabel` and `McpToolOutput` (`./schemas`), `buildMcpToolName`
(`./transcript`), `noLaterTurn` (`./plugins`), `isStrictlyWithin`
(`./node`), `codexBackendModelId` and `DEFAULT_EFFORT` (`@texra-ai/llm`).
After this run the only names nobody imports and no live name names are
`NativeEntryModule` and `NativePluginHost`, which stay (above).

Stays, with its reason:

- `RunServices` and `PlatformServices` on `./host`, though `./plugins`
  signatures (`PluginToolServices`, `ChildRunsShape`, `ProcessTurn`) name
  them: they list what a host process serves, and a plugin passes them
  through.
- `RouteUnavailable` on `./host`: only the harness's own tests import it,
  but `CallFailure`, `ownKeyCredential` and `readModelOptions` fail with it.
- `SubscriptionCoordinator` and `ChatgptSession` on `@texra-ai/llm/node`:
  only llm's tests import them, but `SubscriptionAccounts` names them.
- `onAppSignal` and `subscribeAppSignal` beside `appSignalStream` on
  `./host`, one importer each: `onAppSignal` isolates a throwing listener
  with a warning that `Stream.runForEach` over the stream does not, and
  `subscribeAppSignal` subscribes before the caller reads the state; both
  live in `platform/appSignals.ts`, which #15216 edits.

### Re-check (2026-12-03, at `7c2a341`)

Measured as the 2026-11-26 re-check was, over the nine entries: the files
outside a name's own package's `src/` that import it, and the public exports
that name it in their declaration (an `Effect.fn` constant's written
`Return<…>` and a service constant's type arguments included, so
`helperCall` names `NormalizedUsage` and the `ToolCatalog` constant names
`ToolCatalogShape`) or in the resolved type the docgen report prints. A name
is live when a file imports it or a live name names it; the rest are free.
No file imports an entry through a namespace, a dynamic `import()` or a
`vi.mock`. The counts before differ from the last run's after because the
PRs merged since added, moved and removed names.

| Entry                | Names     | Imported by nobody | Free  |
| -------------------- | --------- | ------------------ | ----- |
| root                 | 45        | 13                 | 0     |
| `./schemas`          | 285 → 282 | 45 → 42            | 3 → 0 |
| `./transcript`       | 70 → 68   | 21 → 19            | 2 → 0 |
| `./plugins`          | 137 → 136 | 56 → 55            | 3 → 2 |
| `./builtins`         | 8 → 7     | 1 → 0              | 1 → 0 |
| `./host`             | 95        | 29                 | 0     |
| `./node`             | 62 → 60   | 5 → 3              | 2 → 0 |
| `@texra-ai/llm`      | 103 → 102 | 10 → 9             | 1 → 0 |
| `@texra-ai/llm/node` | 26        | 7                  | 0     |

The two free names left are `NativeEntryModule` and `NativePluginHost`,
which stay (below).

Landed, one commit per entry, no name renamed and nothing re-exported:

- `./schemas`: `MessageType`, deleted with the schema it was derived from
  (nothing read either); `NonNegativeFiniteSchema` and
  `PositiveFiniteSchema`, which the harness's own schemas keep importing from
  their module.
- `./transcript`: `EventInputSchema`, file-local in `sessionViewInput.ts`
  (its one reader is `SessionViewInputSchema`'s union), and `isMcpToolName`,
  read only by the harness's tool rows. The entry's summary and the views
  guide (`docs/api/views-and-transcripts.md`) no longer link them.
- `./plugins`: `scopedClient`, read only by the built-in web fetcher;
  `scopedOkClient`, which the app's plugins use, stays.
- `./builtins`: `AGENT_TOOL_NAME`, read only by the harness's delegation and
  transcript code; the plugins guide names the `agent` tool without it.
- `./node`: `getPathSegments`, which the storage layout and the path checks
  keep importing from `pathCore.ts`, and `isNotADirectoryError`, file-local
  in `fsEntryExists.ts` beside `meansAbsent`, its one reader.
- `@texra-ai/llm`: `DEFAULT_EFFORT`, file-local in `reasoningChoice.ts`. Its
  last outside importer was the agent CLI's effort setting, which #15268
  deleted.

#15230 closed unmerged, so the Codex and Claude Code plugins stay, and eight
of the nine names the last run left for it keep one importer each in
`packages/texra/src/tools/agentCli/`: `causeChain`, `formatWallTime`,
`previewLabel` and `McpToolOutput` (`./schemas`), `buildMcpToolName`
(`./transcript`), `noLaterTurn` (`./plugins`), `isStrictlyWithin`
(`./node`) and `codexBackendModelId` (`@texra-ai/llm`). The ninth,
`DEFAULT_EFFORT`, landed above.

The signature rule holds with no move: no export of the root, `./node`,
`./schemas` or `./transcript` names a type only `./host` exports, and on
`./plugins` only `ChildRunsShape` and `PluginToolServices` (naming
`RunServices`) and `ProcessTurn` (naming `PlatformServices`) do.

Stays, with its reason, each reason re-read at `7c2a341`:

- `NativeEntryModule` and `NativePluginHost` (`./plugins`), free: a
  third-party `harness.mjs` is written against them.
- `DEFAULT_MODEL_CAPABILITIES` (`@texra-ai/llm`): only tests import it (a
  harness suite, an llm suite and `src/test-kernel/`), and it is part of the
  llm-zoo catalog the entry re-exports.
- `PlanQuotaFailure` (`./schemas`): imported by nobody, named by `./host`'s
  `PlanQuota`; its schema, beside it, is imported by the app's browser-safe
  `subscriptionUsage.ts`.
- `RunServices` and `PlatformServices` (`./host`), `RouteUnavailable`
  (`./host`), `SubscriptionCoordinator` and `ChatgptSession`
  (`@texra-ai/llm/node`), `onAppSignal` and `subscribeAppSignal` (`./host`):
  the reasons the 2026-11-26 list gives still hold, each name named by a
  live export or imported by one host or app file.

### Re-check (2026-12-14, at `4d0ffb9`)

Measured as the 2026-12-03 re-check was, with one more test: a name a
published declaration names by reference stays, since the harness build's
forgotten-exports check (`packages/harness/scripts/forgotten-exports.mjs`)
fails on any name a signature uses that no entry exports. Landed, nothing
renamed and every name kept in its module for its harness callers and tests:

- `./node`: `withExtendedPath` (`pluginHooks.ts` and a harness test read it).
- `./plugins`: `runEntryUnder` with `RunStorageEntry` (read by
  `ownRunFile.ts`) and `withRequestTimeout` (read by `retryTransientFetch`).
- `./schemas`: `resolveBypass` with `ApprovalBypasser` (`runBypasses` stays),
  `factName` (`FactName` stays), and the schemas `ApprovalPolicySchema`,
  `AssembleTraceResultSchema`, `ExportNodeSchema`, `RunFileEntrySchema`,
  `RunRecordFieldsSchema` and `UserQuestionAnswersSchema`, whose types stay.
- `./transcript`: `DisplayRowSchema` and `TranscriptSubscriptionSchema`
  (`DisplayRow` on `./schemas` and `TranscriptSubscription` stay).
- `./host`: its copy of `RouteUnavailable`. The root exports it; the
  forgotten-exports check reads all entries as one surface, the bundles share
  chunks, and `./host` signatures already name `./plugins` types
  (`ownKeyCredential`'s `SettingsStores`).
- `@texra-ai/llm`: `TurnRequestSchema` (`TurnRequest` stays).

Stays, with its reason:

- `DefineToolOptions` (`./plugins`): `defineTool`'s parameter names it.
- `ToolCatalogShape` and `PluginContext` (`./plugins`): the `ToolCatalog`
  constant's type names the shape, and the shape's `processServices` names
  `PluginContext`; the app and the CLI call the catalog's members.
- `DEFAULT_MODEL_CAPABILITIES` (`@texra-ai/llm`): the reason the 2026-12-03
  list gives still holds.

### Sequencing with work in flight

On 2026-10-21 the owner set this order:

1. `fix/race-conditions-one-owner`. It edits session open and close, the inbox
   and `runRegistry`, so it lands before lane 2b. Merged (#14210).
2. `feat/script-launched-goal` (#14201, merged). It edits the goal plugin, which
   lane 4b moves.
3. The debt-cleanup branches (`claude/debt-*`), all merged or closed by
   2026-10-22. Item 2 (#14193) folded the llm OAuth files ahead of lane 3's
   `.catch` removal. Item 7 (#14191) changed `openSettings` in both GUI host
   request files. Item 5 (#14197) shrank the deep-import baseline. Item 8
   (#14198) was closed unmerged, so lane 1 moves its two imports (`AgentTrace`,
   `describeFollowUpFailure`) itself.
4. This design's lanes.

One later PR is not in the owner's order but also precedes the lanes whose files
it edits: #14199 (merged; fallback chains: `agent/runtime`, the llm OAuth files,
`claudeAgent.ts`) before lanes 2b and 3.

The "Pre-water night launch priorities" review (2026-10-21) ranked two items
first: finishing the move of tool-edit approval into the loop, and putting the
remaining built-ins on `ToolContext`. Its author corrected the first on
2026-10-22, after reading `main` at `1c68e67`. Tool-edit approval cannot move
into the loop as bash's did. The bash guard spells its command from the input
alone, but an edit's proposal is computed by the body, the person may change it
in the diff view, and the body writes what was approved. So the approval is
mid-body by necessity. `applyApprovedFileEdit` (`tools/fileEditFlow.ts`)
composes it for EditTool and WriteTool; the app's AcceptRunFilesTool composes
the same two primitives (`requestToolEditApproval`, `approvedWriteConflict`)
directly. The `presentToolEdit` port stays: it carries the original and proposed
content that the durable `request.opened` deliberately omits.

Lane 4b therefore starts with the fence itself. The two `tools/approval/`
modules stay in `tools/`, which the layout above makes the engine, and none
moves to `builtins/`: `toolEditApproval.ts` reads the session's `Approvals` and imports
`@agent/runtime/RunCall`, and `approvedWrite.ts` imports `@platform/rootedFs`,
which the fence's
public-imports rule forbids a built-in. `requestToolEditApproval` stays the one
request path for edits, which `applyApprovedFileEdit` and AcceptRunFilesTool
both call. No shared preamble is left to fold: the bash guard decides in the loop
(`agent/runtime/loop/toolGuard.ts`), and the edit path asks
`approvals.permission` (`toolEditApproval.ts:91`). Putting the other built-ins on `ToolContext` stays part of the fence.

## Risks and non-goals

- **The session merge collides** with open work on `runRegistry.ts` and
  `SessionEvents.ts`, the two most-edited files. That is why it follows the
  race-fix branch.
- **The fence may show that a built-in needs something no app plugin should
  have.** Such a tool is engine code: it moves to `tools/`, and no new export is
  added for it.
- **Alias scoping** must still serve `tsconfig.test-kernel.json`, which today
  extends the root `tsconfig.json`.
- **`./host`** is smaller but nothing forces it to shrink. Its api-report diff
  is the only check. On 2026-11-26 none of its names was free (the
  re-check above), so what shrinks it now is moving its consumers, not
  deleting names.
- **The timed follow-up's `notBefore`** needs a `followup.queued` version bump
  either way; after the freeze it costs one identity upcaster more (1.0 PRD,
  decided 2026-10-30).
- Non-goals: a second dialect, third-party code in process, a daemon, request or
  task kinds, in-process hooks, and cross-protocol history conversion. A model
  switch across protocols is refused early.

Still open after this design: about 350 lines of duplicated lowering across the
llm adapters; `sessionViewUpdate.ts` at 1,169
lines (1,074 at `c78e9f9`; 1,045 on 2026-11-26, of which 286 are comments
and blank lines: a reducer over six input tags and the display row kinds,
each concern in its own functions, with no fact kept twice found; what is
left is small, such as the eleven `applyRunEvent` cases that return the
run unchanged, which stay: the switch is exhaustive over the view's own row
kinds, so a new kind fails to compile until it is placed, and a `default`
would drop it silently; `createRun`'s spread of an untyped object and the
relink re-read's own guard went on 2026-11-26 evening); the CLI approval stack versus the webview request panels; and four
CLAUDE.md rules with no check (the barrel ban, the single-caller ban, renderer
`Date.now()`, and silent degradation outside the harness and llm).

## Owner questions

1. **The Promise entry.** Ship it as the argued exception to the 2026-09-21
   ruling, or keep the Effect-only surface? _Recommend: ship it last; deleting
   it costs one file._ Answered: the Effect-only surface holds and `./promise`
   is not built (see the note under Public surface).
2. **`./host`.** Keep about 37 host-composition names on a subpath with no
   stability promise, or move them into `packages/texra`? _Recommend: the
   subpath now, and move them as the hosts' imports shrink._ Answered by the
   2026-10-28 re-check: the subpath stays; only the team launch code and the
   picker wire types are app vocabulary to move.
3. **History as a package.** Keep it as a lint zone in `session/` until a second
   embedder is named? _Recommend: yes; the rename stays cheap._ Not for 1.0: the release PRD's
   layout comparison keeps `controllers/` and builds no `session/` directory.
4. **The `texra.` namespace.** Prefix at the store boundary, with stored keys
   unchanged? _Recommend: yes; nothing migrates._ Answered by #14364: `settingsCatalog`
   takes a `namespace`, which the stores add (`shared/state/stateSettings.ts:665`).

## Verified

- Read `main` at `08455c8`, and re-checked the load-bearing claims at `1a553be`:
  `Database.ts:18`, `:68-69`, `:241`, `:246`, `:1032`;
  `processRuntime.ts:27-42`, `:97-120`; `stateSettings.ts:72`, `:858`;
  `PromptBuilder.ts:32`; `RunHistory.ts:365-377` against `SessionHandle.ts:316`;
  `tools/plugins.ts:182`; `runtimePresentationEvents.ts:20-26`;
  `rowVersions.vitest.ts:104`; and the line counts of `validationModel.ts`
  (547), `agentPresets.ts` (192), `common/teams` (372), `iconNames.ts` (138),
  `copilotRouting.ts` (225, since deleted with Copilot support) and
  `quotaFallbackRoutes.ts` (71, since deleted: its words moved to the app's
  copy).
- The import graph was computed by resolving every `tsconfig.json` alias over
  about 1,400 files and 10,000 import statements at `08455c8` (the exact figures
  depend on the file filter). The harness deep-import set matches
  `config/ratchets/harness-deep-import-baseline.json` exactly.
- The pi-durable comparison reads its `README.md`, `package.json` (1.3.0),
  `CHANGELOG.md` and `docs/spec.md` at `earendil-works/pi` main.
- Not run: any prototype, or any build or test of the proposed lanes.
