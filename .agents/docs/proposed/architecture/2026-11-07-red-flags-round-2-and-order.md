---
created: 2026-11-07
status: proposed (owner review)
---

# Red flags outside the harness core, and the order for everything still open

Origin: the owner's questions on 2026-11-06, "do we have more design red
flags?", "in what order is it best to do them? scan the other parts too",
and "it should be Effect-native and use the best Effect solutions". Round 1
(`../../evidence/2026-11-05-design-red-flags/`, areas A–F and L) read the
harness core and the hosts' session paths, and
[root designs, Effect-native](./2026-11-05-root-designs-effect-native.md)
(R1–R10) owns what it found. Round 2 read everything round 1 did not: eight
read-only audits, one per area, under one
[brief](../../evidence/2026-11-06-design-red-flags-round-2/BRIEF.md), with
every claim as `path:line` and grepped consumer counts, in
[`../../evidence/2026-11-06-design-red-flags-round-2/`](../../evidence/2026-11-06-design-red-flags-round-2/):

| Area | Report                                                                                              | Scope                                                                         |
| ---- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| G    | [app controllers](../../evidence/2026-11-06-design-red-flags-round-2/G-app-controllers.md)          | `packages/texra/src/controllers/`, `hosts/`, `telemetry/` and neighbours      |
| H    | [app tool plugins](../../evidence/2026-11-06-design-red-flags-round-2/H-app-tools.md)               | GitHub, Lean, Zotero, arXiv, agent CLIs, plugin registration                  |
| I    | [LaTeX and documents](../../evidence/2026-11-06-design-red-flags-round-2/I-latex-documents.md)      | `latex/`, `replacement/`, `tools/latex/`, `tools/documents/`, `agent/output/` |
| J    | [UI kit](../../evidence/2026-11-06-design-red-flags-round-2/J-ui-kit.md)                            | `packages/texra/src/ui/`, `packages/texra/src/shared/`                        |
| K    | [CLI](../../evidence/2026-11-06-design-red-flags-round-2/K-cli.md)                                  | `packages/cli/src/` outside round 1's F and the CLI-service note              |
| M    | [harness tools and platform](../../evidence/2026-11-06-design-red-flags-round-2/M-harness-tools.md) | built-in tools, `platform/`, `utils/`, `skills/`, `plugins.ts`                |
| N    | [VS Code and desktop](../../evidence/2026-11-06-design-red-flags-round-2/N-vscode-desktop.md)       | `packages/extension/src/`, `packages/desktop/src/`, `packages/trace-viewer/`  |
| O    | [llm providers](../../evidence/2026-11-06-design-red-flags-round-2/O-llm-providers.md)              | `packages/llm/src/` outside round 1's D                                       |

Surveyed on `main` at `6bbe08d`. Every Effect API named here and in the
reports was checked against `node_modules/effect` 4.1.2's `.d.ts`; each
report ends with an "Effect-native mapping" table that cites the line. One
assumption failed and is corrected everywhere, this note's parent included:
4.1.2 has no `Layer.scoped`. `Layer.effect` (`Layer.d.ts:1166`) already
provides a `Scope` to its program, so a layer that acquires a resource is
`Layer.effect` over `Effect.acquireRelease`.

A finding is cited as its area and number (`G1`, `N10`); the evidence, the
deletion list with consumer counts, and what each one gives up are in the
report.

## What round 2 found: six decisions made in the wrong place

About ninety findings across the eight areas come from six decisions, each
made per module where one Effect value already answers it. The species are
round 1's; the places are new. Rule 7 of the root note ("a fact that lives in
this process lives in one Effect value") holds outside the core too.

| #   | The decision, as it should be                                                       | The primitive (4.1.2)                                                                                                     | Where it is broken today                                 |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| S1  | A request, a window or a subscription has one lifetime: its `Scope`                 | `Scope.addFinalizer`, `Effect.acquireRelease`, `Effect.forkIn(_, scope)`, `FiberMap`/`FiberHandle`/`FiberSet` per owner   | G1, G2, G7, I11, N9, N10, H1, H5, K5, K10                |
| S2  | A value that changes is one ref; readers subscribe, the latest wins                 | `SubscriptionRef` + `changes`, `Stream.switchMap`, `Stream.zipLatest`, `Stream.debounce`, `Stream.changes`, `Latch`       | G3, G6, M1, M9, H6, K1, K3, K6, N8, J1, J3, J5           |
| S3  | A process fact is served by a layer, not held in a module variable                  | `Layer.effect`, `Context.Reference`, `Effect.cachedWithTTL((exit) => …)`, `RcMap` with `idleTimeToLive`, `Cache.makeWith` | M2, M7, H10, K4, G11, I12; round 1's F7                  |
| S4  | A host-neutral flow is written once; a host owns one verb                           | one app body over a `Context.Service` per verb; `Layer.succeed` per present host service                                  | N1, N2, N3, N4, N10, G4, G5, K9, H8, H9; R10's extension |
| S5  | A fact is stored once and a grammar is spelled once                                 | one `Schema` (`TaggedUnion`, `TemplateLiteralParser`, `ReadonlyMap` with its `Iso`) and one owning table                  | I1, I2, I4, I5, H4, J4, J10, M3, M5, O1, O2, O6, I10     |
| S6  | A failure is typed at its boundary, not wrapped, cached as success, or checked late | the typed error channel, `Effect.catchTag`, `Effect.retry({ while, schedule })`, a failing `RcMap` lookup                 | I9, H3, M2, G10, I3, J2, I8                              |

## The order

### Rules the order follows

1. **A small fix that changes behaviour goes first.** I9 is a latent defect
   rather than structure, and one PR (step 0). M3 was the other; it was
   refused on investigation (below).
2. **A root before what it replaces.** The root note's rule stands: no
   consolidation lands inside a model a root below replaces. G4, G5, N2, K5
   and K9's controller half are R10's; J7 is R6's; M8's tag side is R8's.
   They land inside those PRs, not before.
3. **A second implementation before a cleanup inside one.** Deleting a host's
   copy of a flow (S4) or a hand-rolled twin of a scope (S1) removes the most
   change amplification and the most fiber-fighting calls per line changed.
4. **An open PR's files after it merges.** 14713 and 14777 above.
5. **Few PRs: one per package, a second only where a step waits on another
   PR** (owner, 2026-11-07: PR count is the cost, not the safety). Each PR
   deletes the hand-rolled version of what it replaces (AGENTS.md "New ports,
   facades and template methods delete what they replace in the same PR"),
   and its body cites the finding ids it closes, one section per step, and
   the ones in its files it leaves, with why.

### Step 0: one small fix, any time

- **I9, a compile that succeeds without a PDF.** `compileLatex2Pdf`
  (`latex/texTools.ts`) answered `ok` on the engine's exit code; five of its
  seven callers trusted it and two checked the file their own way. One
  `fs.stat` inside its `Effect.fn` makes `ok` mean "a non-empty PDF exists";
  the callers' post-checks and the options schema decode go. Landed in
  PR 14783 (2026-11-07).

#### M3: refused on investigation

M3 proposed one owner for the environment a child process starts from, over
`inheritedEnv` (shell commands, agent CLIs), `serverEnv` (MCP servers) and
`makeMachineGitEnv` (plugin fetches, Overleaf clones), with the git helper
moved onto the project's `.env`. Checked against the tree on 2026-11-07, it
buys nothing and costs a hole:

- The two credential vocabularies leave no gap. All eleven names in
  `API_KEY_ENV_NAMES` match the MCP server's
  `/KEY|PASSWORD|SECRET|TOKEN|CREDENTIAL/i`, so every credential the harness
  reads is already withheld from an MCP server. The only name one withholds
  and the other does not is `TEXRA_APPROVAL_POLICY`, which matters only to a
  nested texra.
- The machine git helper reads `process.env` on purpose. It runs at plugin
  install and Overleaf clone, outside any project's approval; a project's
  `.env` that set `GIT_SSH_COMMAND` (not in `GIT_UNSAFE_ENV_KEYS`) would run
  an arbitrary command there. Shell commands already see the project's
  `.env`, but they run under the run's approval policy.
- The owner kept shell commands' credential-shaped names (2026-11-07), so a
  shared policy would differ per kind of child anyway: the three functions
  are three policies, not one policy spelled three times.

Recorded as `RT-child-environment-one-owner` in
`.agents/docs/refuted-candidates.json`. New evidence that reopens it: a
credential the harness reads whose name the MCP regex misses, or a child
kind that should see a project's `.env` without running under approval.

### Lanes that run in parallel

Each lane is a sequence; lanes share no files, so several sessions can drive
them at once. A step is numbered lane.step (3.1 is lane 3's first step) and
lists the findings it closes and the primitive.

**Lane 2, the view and the hosts' verbs** (package A; the largest lane).

1. **R6**, the view carries `position`, `outcome`, `holder`, `actions`; one
   app function maps them to words. J7 (three tone tables, two of which
   disagree) lands here. This step unblocks the rest of the lane. Done:
   PR 14789 (rows R6, C1, C2, J7). `RUN_PHASE`, `durableOutcome`,
   `isTerminalOutcomePhase`, `HISTORY_RUN_STATUS` and `cliRunStanding`
   have 0 references; `statusKey` stays as a field of the task listing
   (8 references, `packages/texra/src/controllers/server/protocol.ts`),
   whose `actions` were refused (`RT-listing-entry-actions`).
2. **R10's hosts' verbs, exit code and drainer**, with G4 (`openGuiWindow`'s
   contract typed from four controllers' parameter lists, the thirteen-field
   bag), G5 (a refused launch presented from three sites, final output opened
   from two, three pass-through ports), N2 (binding tables carrying whole
   flows), K5 (the chat's exit decided in one place and run from three) and
   K9's controller half. After PR 14713 for `hostRunActions.ts`; one PR with
   step 2.3. Done except one refused part: the GUI half with G4, G5 and
   N2 in PR 14794, the drainer (F6) in PR 14794, K5 and K9 in PR 14802,
   the chat's launch path (F3) in PR 14875 (rows R10, G4, G5, N2, K5, K9,
   F3, F6); `createHostRunActions` is the one action body. The one exit
   function was refused (`RT-cli-exit-code-one-function`), so
   `setExitCode` stays (15 references in `packages/cli`). The remainders
   are the 2026-11-15 rows CL-1 (K9's 21-field bag, #14975) and TC-2
   (G4's `FileOpResult`, #14973), both landed.
3. **R8's second half**, with M8 (platform ports carrying app facts as
   optional members; `WorkspaceRoots` restating `GlobalStorageFs` and
   `AppState` as fields). Taken on 2026-11-07 as far as the evidence below
   carries it. Done in PR 14802 (rows R8, M8, B7), with the refused parts
   below; `SessionHostInteractions` has 0 references. Its remainder, the
   app's command directories read from a module cache, is the 2026-11-15
   row TC-6, landed in #14973.

#### R8's second half and M8: what landed and what was refused

Landed: the session's `Interactions` is a record over a
`SubscriptionRef<Option<HostInteractions>>` (the attached host) and a
`Queue.sliding(256)` of the notices no host presented, built in the
session's scope (`Interactions.make`); a host attaches for its caller's
scope (`attachInteractions`), and the answerer ends when the session
detaches its host, so `SessionHostInteractions`, its replay array, `use`,
the `disposed` flag and the answerer's `ended` Deferred went. A window's
own notices go through `presenterOn`. The app's directories on every
command's PATH are a `Layer.succeed(CommandDirs)` the app provides, so
`ProcessServicesOptions.commandDirs` and the unused
`AgentPlatform.commandDirs` went. `AppStateStore.changes` was already
required.

Refused on investigation:

- **The rooted filesystems as fields of `SessionRoots`.** The two tags are
  not two copies of the roots: eleven host boundaries (the settings view,
  VS Code commands, the CLI's memory commands over a `Pick` of the roots)
  run a program over a project's files with no session, by
  `withSessionFs(roots, …)`. As fields of `SessionRoots`, each would build
  the whole session roots value (both rooted views and every store) to
  hand a LaTeX helper its workspace view, and every program that needs one
  rooted filesystem would require the session's roots. Two tags deleted, a
  builder renamed, wider requirements: no element removed. The controllers'
  `WorkspaceRoots` tag is a separate fact: the storage key of a session
  graph, provided as `{ storage }` alone by the read-only and remote views
  (`readSessionView.ts`, `projectDatabase.ts`, `Database.ts`), which hold
  no roots. Recorded as `SESSION-roots-carry-rooted-fs`.
- **`WorkspaceRoots` without `globalStorage` and `globalState`.** Both are
  read as data by code below `platform/`, where `AppState` and
  `GlobalStorageFs` are defined: the settings catalog resolves a
  `globalState` row against the `SettingsStores` the caller holds
  (`shared/config/settings.ts`, "there is no ambient reader"), and the
  plugin record, trust and managed directories take `PluginEnv`
  (`globalState`, `globalStorage`) in `common/plugins/`. Dropping the
  fields moves both services below `common/` and makes the `globalState`
  slot an ambient requirement of every `Settings` read: a redesign of the
  settings contract, not a sweep. Recorded as
  `PLATFORM-roots-drop-global-slots`.
- **`AgentDirectoriesPort.teamMembers` and `resourcesRoot`.** The harness
  persisted a team selection (`shared/schemas/workspaceAgents.ts`,
  `WorkspaceAgentsController.setTeam`) and filtered its catalog by it; the
  optional reader was the one place the app's definition of a team entered.
  Teams and the reader were removed 2026-11-17.
  `resourcesRoot` is where a host's bundle sits, a host fact the harness
  reads for the plugins' agent directories and the creator's docs; it is
  absent for an embedder that ships none. Neither is an app fact restated.

**Lane 3, one lifetime per request and window** (package B; no root).

1. **The tool-edit preview: G1 + I11.** The request's `Scope` (the fiber
   `followPendingRequests`' `FiberMap.run` already gives it) is the only
   "finished": the temp files are finalizers of a child scope forked first,
   a preview's fiber is in the request's scope, and `Semaphore.make(1)` per
   entry is "one LaTeX operation at a time". Deletes `settled`, `isSettled`,
   `workspaceTempCleanup`, `latexOperationInProgress`, `registerCleanup` and
   one uninterruptible mask. Landed in PR 14784 (2026-11-07). The approval's masks and the
   `applied` Ref wait for R7. N10, one staging for both hosts, was refused
   on investigation (below).

   **N10: refused on investigation.** The two hosts differ exactly where the
   flow matters: the desktop stages each request in a temp directory of its
   own and reads the user's edits from the saved file, while VS Code stages
   into its storage directory and reads the unsaved editor buffer; an
   unapplied edit stays on disk beside the editor in the desktop, and moves
   to an untitled editor in VS Code before both copies go. The shared part,
   writing the two copies, is already one function
   (`writeApprovalTempFiles`). Moving the staging into the controller would
   make it know which files each host removes. What stays duplicated is two
   path getters and two spellings of the diff's title; the title could be
   one string in `ui/copy/toolEditPreview.ts` if the two hosts should show
   the same one. Recorded as `RT-tool-edit-staging-one-owner`.

2. **A window's session: N1 + N7.** One opener as `Layer.effect` over
   `Effect.acquireRelease`, built into the window's `Scope`, used by all three
   hosts; the desktop's open projects as `RcMap` keyed by root, so the
   bindings map, its hand diff, the `released` flag and the Symbol-keyed lane
   go. Done in PR 14799 (rows N1, N7): one `openProjectSession`, and the
   open projects behind one `Semaphore`; the `RcMap` design was refused
   (`RT-desktop-projects-rcmap`). Its remainder, the recent-projects
   mirror, is the 2026-11-15 row DT-5, landed in #14976.
3. **The desktop window and renderer: N9, N5, N4, N8.** `FiberHandle` with
   `onlyIfMissing` and a `Deferred` for the window's lifecycle; one `post` for
   the renderer with its failure surfaced, not a fallback "so tests work";
   one presenter as a `Context.Reference`; the editor pane's five generation
   counters as one `FiberHandle.run` per supersedable read. Done: N9 as one
   `WindowState` and N4 in PR 14799 (N9's `FiberHandle` design refused,
   `RT-desktop-window-fiberhandle`), N5 in PR 14791, N8 in PR 14806 (rows
   N4, N5, N8, N9).
   **Lane 4, plugins** (package C, but I8 + H10 are package F's; each PR stays
   inside one plugin).

4. **Lean: H5 + H7, then H6 and H8.** The pool on `LayerMap`'s own `RcMap`
   count with a lease in the run's `Scope`, which deletes the second refcount,
   the owners table and the module `WeakSet`; the roster derived from
   `RcMap.keys`; the per-file condition variable as a `SubscriptionRef` per
   file read with `Stream.takeUntil` and `Stream.debounce` under
   `Effect.timeout`; the port without optional host hooks. Landed in
   PR 14790. Rule 3 then took the step further: the port's second
   implementation, the VS Code Lean 4 extension bridge, served only a
   window's local fallback once a folder window's tasks ran in the
   background service, so it was deleted with the host's `lean` option
   and the probe's VS Code branch ("One Lean backend", 2026-11-17); the
   port has one implementation, the `lake` pool.
5. **LaTeX tools and arXiv: I6, I10, I8 + H10.** One latexdiff orchestrator
   failing with `Schema.TaggedError`s; the toolchain catalog as data rendered
   by one function, not prose parsed back; the arXiv download as
   `Stream.run(NodeSink.fromWritable(…))` under `Effect.timeout` with
   `Effect.retry({ while })` on the typed error, and its rate limit served by
   the plugin's `processLayer` (`effect/persistence`'s `RateLimiter` over
   `layerStoreMemory`) instead of a module `SynchronizedRef`. Done except
   I8: I6 in PRs 14790 and 14796 (`LatexDiffManager` has 0 references),
   I10 in PR 14790, H10 in PR 14786; I8 refused
   (`ARXIV-download-retry-cause-pair`), its tar extraction as a stream left
   open as unproven (rows I6, I8, I10, H10). I10's remainder is the
   2026-11-15 row TT-10, landed in #14973.

**Lane 5, the harness's built-in tools** (package F).

5. Set aside with PR 14773 (owner, 2026-11-07; superseded by 14940), not
   in the order: M4 (the
   plan tool reads its fact row, not its own past tool results) and
   H9 (a plugin reaches its host one way). Still open, both held
   (rows M4, H9). M4 holds: `runPlanAsGoal`
   (`packages/harness/src/tools/plan/PlanTool.ts`) still finds its goal by
   decoding its own past `plan` results. H9 is held whole.

## Who takes what

### C. Plugins

- **Goal:** each plugin's state is one structure with one lifetime; each
  plugin PR stays inside that plugin.
- **Steps:** 4.1 GitHub (H1 + H2, then H3 + H4), 4.2 Lean (H5 + H7, then H6
  and H8), 4.3 the document task's record (I5, I4, I1, then I2, I3, I7 and
  J9; after PR 14713), 4.4's I6 (one latexdiff orchestrator) and I10 (the
  toolchain catalog as data).
- **Files:** `packages/texra/src/tools/github/`, `tools/lean/`,
  `tools/documents/`, `agent/output/`, `latex/latexdiff/`,
  `shared/constants/latexToolchain.ts`. The Lean port's VS Code half is
  gone (lane 4, step 2): every host runs the `lake` pool.
- **Leave to F:** `latex/arxivProcessor.ts` and `tools/arxiv/` (I8 + H10).
- **PRs:** two. GitHub, Lean, I6 and I10 now; the document task's record
  once PR 14713 has landed.
- **Done when:** the steps have landed or been refused with a record; H's
  23 `Deferred`s (15 in `leanServer.ts`) have mostly gone.

### F. Small items (this session)

Done as one PR, #14786 (2026-11-07), after each finding was re-checked on
`main`:

- **Landed in #14786:** M5 (the route table's `kinds` column; the summary
  had listed `/executions/<id>/children`, which no route serves), H10 (the
  plugin's `RateLimiter`, a token bucket of one token per 3 seconds), G10's
  unread fields (`ExternalOpenFailed.kind`, `PromptFailed.member`,
  `TranscriptExportFailed.step`), and a false comment on `RcMap` failures.
- **Refused:** M2. `RcMap` has no read that does not acquire, so a root run
  sweeping its keys would wait on starts in flight and renew every idle
  server; the failed-key set stays. I8's parts: the `catchCause`/`failCause`
  pair keeps a cleanup defect a typed retry would drop, and `autoIndent`
  and a null `formatter` are two facts (a null formatter with indenting
  asked says formatting is off).
- **Not small, out of package F:** G9 (the usage log's close must try each
  queued batch once, warn at 5 s and not hold the process; the stream design
  gives no close), M1 (scheduling, publication and `refresh`'s wait together),
  G10's one `HostFailed` (it spans the hosts packages A and B edit), and
  I8's tar extraction as a stream (needs proof the writable's end covers the
  file writes). M6 was not reached. Since then G9, M1 and M6 landed in
  PR 14810 and the one `HostFailed` in PR 14802; the tar stream is still
  open.
- **Still package F's, later:** 8.1, the module-level facts, one package at a
  time after that package's owner has landed there; M10 last. Both have
  since landed (step 8.1 and step 5.4 above).

## Findings by area

Each finding with its species and its place in the order; "—" is a batched
item a report lists without a lane. Full deletion lists are in the reports.

| Id  | Finding                                                                                     | Species | Step      |
| --- | ------------------------------------------------------------------------------------------- | ------- | --------- |
| G1  | the tool-edit preview fights its own scope: five `uninterruptible`, a `settled` Deferred    | S1      | landed    |
| G2  | the process recorder: two booleans, two Deferreds, a detached fiber, a listener Set         | S1, S2  | 3.7       |
| G3  | the host snapshot as a hand-written `SubscriptionRef`; capabilities as optional members     | S2      | 3.2       |
| G4  | `openGuiWindow`'s contract typed from four controllers; a thirteen-field bag                | S4      | 2.2       |
| G5  | `hostRunActions`: refused launch from three sites, output from two, pass-through ports      | S4      | 2.2       |
| G6  | the onboarding funnel as a boolean, a lane and a mutable `current`, its state three times   | S2      | 3.2       |
| G7  | `SessionBridge`: nullable replay fiber and queue, a scope `_tag` test, every request masked | S1      | 3.7       |
| G8  | the settings body repaints by hand; the host's name as a discriminator                      | S2, S4  | 3.4       |
| G9  | `UsageLogService`: an array queue, a dropping trigger, a boolean, a lane, once-flags        | S1      | 8.2       |
| G10 | `uiHosts.ts` 52% prose; nine error tags nothing branches on                                 | S6      | 8.3       |
| G11 | batched: process layer optionals, setup launch outcomes, module probe caches, …             | S3      | 8.1       |
| H1  | "run R subscribed to K" in two tables joined by a hand-off protocol                         | S1, S3  | 4.1       |
| H2  | a tick commits state piecemeal; a staged-cache hand-off                                     | S1      | 4.1       |
| H3  | a typed failure wrapped in a defect carrier, unwrapped at four sites                        | S6      | 4.1       |
| H4  | the target grammar in six modules; three registries per command                             | S5      | 4.1       |
| H5  | the Lean pool's second refcount, run-owners table, module "once per run" set                | S1, S3  | 4.2       |
| H6  | a per-file condition variable re-armed per notification                                     | S2      | 4.2       |
| H7  | the server roster as a second record of the pool, with a generation counter                 | S5      | 4.2       |
| H8  | the Lean port's optional host hooks; command rows one host answers with an error            | S4      | 4.2       |
| H9  | a plugin reaches its host six ways; a capability as a bare flag                             | S4      | held      |
| H10 | the arXiv rate limit as a module `SynchronizedRef`                                          | S3      | landed    |
| H11 | batched: two Zotero classifiers, a field-scan decision, two `AppSignals` paths, …           | —       | —         |
| I1  | a revision's record as a mutable map six modules write into                                 | S5      | 4.3       |
| I2  | an output's lineage as two fields flattened to one path, origin re-derived                  | S5      | 4.3       |
| I3  | the compile outcome in script variables, a sentinel path and three setting reads            | S6      | 4.3       |
| I4  | a task's documents reported twice; five compatibility defaults on persisted shapes          | S5      | 4.3       |
| I5  | the `r<N>` grammar at eight sites with two meanings                                         | S5      | 4.3       |
| I6  | two latexdiff orchestrators; a service as three one-use classes                             | S5      | 4.4       |
| I7  | the extraction ladder decides "which files may this reply name" twice                       | S5      | 4.3       |
| I8  | the arXiv download hand-joins a promise; a cause wrapper around `Effect.retry`              | S6      | 4.4       |
| I9  | `compileLatex2Pdf` reports success before the PDF exists                                    | S6      | landed    |
| I10 | the toolchain catalog's install advice as prose parsed back                                 | S5      | 4.4       |
| I11 | the LaTeX preview re-implements the request's scope                                         | S1      | landed    |
| I12 | batched: helpers, `applyFor`'s enum, `LatexTrace`, `taskFileSnapshots`'s `WeakMap`, …       | S3      | 8.1       |
| J1  | the webview transport as a hand-rolled RPC beside its own runtime                           | S2      | 3.5       |
| J2  | a response carries both kinds' outcomes; its error decoded and said twice                   | S6      | 3.5       |
| J3  | "what the shell shows" as three nullable fields                                             | S5      | 3.5       |
| J4  | per-run surface state as five parallel maps with a hand-written codec                       | S5      | 3.5       |
| J5  | sixteen pushed settings message kinds for one host record                                   | S2, S4  | 3.4       |
| J6  | two generic dispatchers, one with a test-mode switch                                        | S4      | 3.4       |
| J7  | the UI re-derives status from nine fields; three tone tables                                | R6      | 2.1       |
| J8  | `htmlBuilders.ts`: a sentinel icon, producers' vocabularies in the painter                  | S5      | after 2.1 |
| J9  | renderers that rebuild what the data model split                                            | S5      | 4.3       |
| J10 | `commandCatalog` membership columns its consumers' tables already state                     | S5      | —         |
| K1  | "what the terminal already shows" as three epochs, a render key, a cursor, an oracle        | S2      | 6.1       |
| K2  | the TUI prints the settled prefix in a second order and checks the two agree                | S5      | 6.1       |
| K3  | the typed message has five homes                                                            | S2      | 6.2       |
| K4  | the runtime install and platform init as memoized singletons and a refusing stand-in        | S3      | 8.1       |
| K5  | the chat's exit decided in `leave` and run from three places                                | S1      | 2.2       |
| K6  | the status bar polls two facts on timers and a hand-bumped version                          | S2      | 6.3       |
| K7  | two fitting algorithms; "never drop" as a priority number                                   | S5      | 6.4       |
| K8  | the child list's focus as a reducer reconciled during render                                | S2      | 6.3       |
| K9  | the slash-command registry: a global table from a 21-field bag of optional callbacks        | S4      | 2.2, 6.5  |
| K10 | "which read is current" hand-rolled per site: counters, `interruptUnsafe`, once-flags       | S1      | 6.3       |
| K11 | batched                                                                                     | —       | —         |
| M1  | `toolAvailability`'s latest-wins scheduler, refcount and signal relay                       | S2      | 5.2       |
| M2  | the MCP pool caches a failed start as a success and remembers it in a Set                   | S3, S6  | refused   |
| M3  | a child process's environment decided in four modules, two vocabularies                     | S5      | refused   |
| M4  | the plan tool decodes its own past results to find its goal                                 | S5      | held      |
| M5  | `/executions` paths per run kind spelled three times                                        | S5      | landed    |
| M6  | the background shell's in-memory capture beside its `process.output` rows                   | S5      | 5.3       |
| M7  | eleven process facts in module `let`s; two proxy policies                                   | S3      | 8.1       |
| M8  | platform ports carry app facts as optionals; `WorkspaceRoots` restates services             | S4      | 2.3       |
| M10 | `utils/` holds domain modules; `utils/core/index.ts` a three-topic barrel                   | —       | 5.4       |
| M11 | batched: `JsonStore`'s one-caller options, `FileSecrets.watch`, …                           | S2      | —         |
| N1  | "open a window's session" written by all three hosts                                        | S4      | 3.3       |
| N2  | binding tables carry whole flows where the host owns one verb                               | S4      | 2.2       |
| N3  | the onboarding funnel and the setup launch wired twice; a third credential cache            | S4      | 3.2       |
| N4  | the desktop builds every window port twice to decide "present or not"                       | S4      | 3.6       |
| N5  | renderer reachability as a tri-state optional with a fallback for tests                     | S6      | 3.6       |
| N6  | the progress view's two surfaces as four optional fields and a callback                     | S1      | 3.7       |
| N7  | open projects: a persisted list read four times, a Symbol lane, a hand-diffed map           | S3      | 3.3       |
| N8  | the editor pane's five generation counters and a promise lane                               | S2      | 3.6       |
| N9  | the desktop window's lifecycle as three optionals beside a FiberSet and a Semaphore         | S1      | 3.6       |
| N10 | tool-edit staging implemented twice, down to the preview class                              | S4      | refused   |
| N11 | batched: settings frontend's "not loaded" ×3, trace viewer, logs poll, …                    | S2, S3  | 3.4, 8.1  |
| O1  | the route decided in three steps the harness sequences; the endpoint in three constants     | S5      | 7.1       |
| O2  | reasoning controls decided in `models/` and in each `api/` row                              | S5      | 7.1       |
| O3  | a subscription provider as a one-implementation port memoized in a `WeakMap`                | S3, S4  | 1.4       |
| O4  | the Anthropic codec keeps its own position state beside the assembly's                      | S5      | 7.2       |
| O5  | a synthetic transport identity on the turn, patched back by the harness                     | S5      | 7.3       |
| O6  | "this route takes a document" decided by the harness and by llm                             | S5      | 7.1       |
| O7  | the sign-in flows fight the fiber model                                                     | S1      | 1.3       |
| O8  | the API-key lookup as four projections; its origin re-spelled as a status                   | S5      | 7.3       |
| O9  | batched; "add a provider" touches five files                                                | S5      | 7.1       |
