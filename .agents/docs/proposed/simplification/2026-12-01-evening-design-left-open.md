# The largest design problems: what the 2026-12-01 evening sweep left open

Date: 2026-12-01
Status: proposed

## The run loop and the model call

The part over `packages/harness/src/agent/runtime/loop/`, `run/`,
`ModelInvoker.ts` and `FollowUps.ts`. The problem it looked for is a loop
fact with two owners: a value passed beside the context that serves it, a
decision made in the fold and made again by the loop, two writers of one
resource that commit it in two orders. Landed:

- Compaction reads the run's id, trace, invoker and setting slots from the
  run's context and takes only the cell and the request's binding;
  `CompactionInput`, the loop's `compaction` bag, the `Summary` hand-off
  record and the one-caller `summarize`, `land` and `thresholdTokens` are
  gone (`run/compaction.ts`).
- Whether a delivery ends the turn has one owner, `deliveryEndsTurn`
  (`packages/harness/src/shared/session/inFlight.ts`), read by the fold
  (which now folds a script run's delivery to `results.final` too) and by
  the dispatch; the loop reads the position alone and its `turnEnded` is
  gone.
- `modelSwitchPort`, a one-caller factory, is written at the loop's
  `attachControls` call.
- A retry's rebind commits its `run.config` inside the bind, as a model
  switch does, so both writers of a run's binding put it into force only
  once its row has (`ModelInvoker.ts`).

Open, in the order worth taking:

1. **A compaction after an overflow measures the binding the turn started
   on.** The loop reads `bound` once per round
   (`packages/harness/src/agent/runtime/loop/runLoop.ts:541`) and hands it to
   `compactAfterOverflow` after the invocation (`:598`), but a person's
   retry inside that invocation may have rebound the run
   (`packages/harness/src/agent/runtime/ModelInvoker.ts:766`), and a
   personal-key retry drops the route's window overlay. The summary call
   itself goes out on the binding in force (`ModelInvoker.call` reads
   `run.model`), so its output limit and the threshold are computed from one
   binding and sent on another. Proposed: the compaction reads `run.model`
   itself and takes only the cell. It changes the output limit of a summary
   made after a personal-key retry that then overflowed, so it is a
   behavior change to take on its own.
   Landed 2026-12-02: the compaction reads `run.model` and takes only the
   cell (the boundary's, which reads the binding the loop read just before,
   too); a regression test in
   `packages/harness/test/agent/followUp/ToolUseProgressEvents.vitest.ts`
   rebinds through a person's retry before the overflow.
2. **`consume` normalizes a failed stream's cause, and `tryAttempt` does it
   again.** `consume` reads its stream's exit with `readCause` and re-raises
   each kind (`ModelInvoker.ts:285`, `:289`), and `tryAttempt` reads the
   attempt's exit the same way (`:699`). The only part of the first that the
   second does not do is filling a `ModelError`'s `partialText` and closing
   the trace streams, which an `Effect.mapError` and an `Effect.onError`
   do. Left because the gate (`packages/harness/src/agent/runtime/ModelRetryGate.ts`, `recordExit`) squashes
   the attempt's raw cause between the two: a cause holding both a storage
   refusal and a scoped `ModelError` would cool the route after the change
   and not before. No producer makes that cause today, but nothing proves
   it cannot.
3. **The context-management event's `details` is the constant
   `'tooluse'`.** Its one producer writes it (`ModelInvoker.ts:412`), the
   schema declares it (`packages/harness/src/shared/schemas/contextManagement.ts:17`)
   and the transcript shows it as "Details: tooluse"
   (`packages/harness/src/shared/transcript/projectTranscriptRow.ts:295`).
   A column constant across its one producer is a special case written as
   data. Deleting the field, the producer's value and the row item removes
   a line from the card on every host, so it is a visible change.
4. **A `run.config` is built from a binding five times.** The opening twice
   (`runLoop.ts:373`, `:455`), the model switch
   (`packages/harness/src/agent/runtime/loop/modelSwitch.ts:77`) and the
   rebind (`ModelInvoker.ts:543`) each spell the bound model's id, backend
   and declined routes; the fork spells its source's
   (`packages/harness/src/agent/runtime/forkRun.ts:243`). `configRow` taking
   the binding (`modelId`, `backend`, `declinedRoutes`) would state it once.
   Left because the fork is a child run, which another part of this sweep
   owns.
   Landed 2026-12-02: `configRow` takes the bound model (`modelId` with the
   `RunBinding`) and spells the row's model and binding once; the opening,
   the model switch and the rebind pass what they bound, and the fork names
   its source's model beside the cut's binding.
5. **The opening's two fresh paths end alike.** A fork's opening
   (`runLoop.ts:368`) and a conversation's or script's (`:459`) each build
   their rows as what leads, then the `run.config` and `turn.ready`, then
   enter the run, report it started and answer the commit. One tail over
   `lead` and `handed` removes the copy; the fork's branch then runs inside
   the opening's interruptible preparation, which it skips now.

Checked and left:

- **`ToolPolicy`**, a one-field bag on the plugin surface, and the
  `priceTurnUsage` / `reportUsage` pair: recorded and left in
  `.agents/docs/proposed/simplification/2026-11-23-agent-sdk-readiness-left-open.md`
  and `.agents/docs/proposed/simplification/2026-11-29-data-shapes-left-open.md`; nothing has changed since. The
  pair is also pinned by `packages/harness/test/agent/runtime/run/pricing.vitest.ts`,
  and a turn prices its usage before its `response` row and reports it
  after, so one function would move the report ahead of the row.
- **`AttemptFailure.unsent` beside `recordFailure`'s `observed`**: two
  facts, not one. An unsent attempt is offered no retry; a failed
  observation is offered one but never resent unasked.
- **`ConsumeOptions.position`** (`packages/harness/src/agent/runtime/FollowUps.ts:93`)
  has one caller that passes `false` (`runLoop.ts:552`), but the batch does
  not carry the point it was read at, so the caller is the one that knows.
- **The `attemptStarts` map in `ModelInvoker`**: a send time on the row is
  refused (`RUN-attempt-start-on-the-row`).
- **`Dispatch.run` and `Dispatch.session` in `loop/toolUseDispatch.ts`**:
  the script door's calls run on a `FiberMap` runtime typed over
  `AgentRunServices` (`toolUseDispatch.ts:670`), which does not name
  `AgentRun`, so the record is what carries the run there.
- **A waiting child that failed returns before the one-shot check**
  (`runLoop.ts:621`): it looks like the `stopAfterCycle` return below it,
  but on a resumed child it skips writing `waiting` again, so it is not
  redundant.
- **`guardedToolCall`'s default hooks and body start** are used only by
  suites; the loop passes both. Removing them moves the defaults into four
  suites.

## Child runs and programs

The part over how a run starts and waits for other runs: the delegation
tools (`packages/harness/src/agent/runtime/delegation/`), process runs
(`runtime/processRun.ts`), script and program runs, and child deliveries.
The problem it took: a fact about a child launch decided at each launch
site instead of once where the launch is run. Landed with this note: a
native run's identity is read from its config by `executeAgent` (four
launch sites stated it); `startChildRun` checks the config it is given
(three callers prepared it first); a process turn's failure is its
report's `message` (the plugin-facing `ProcessReport.failure` restated
it); a child's files are probed once, by their real path; the launch the
agent and program tools share is their decoded input, not a hand copy of
twelve fields; one function maps a failed wait to its result; and
`delegation/subagentRun.ts` is folded into its readers.

Open, in the order worth taking:

1. **A run offered `program` without `script` is told the programs by two
   app plugins, and of no other** (carried from
   `2026-11-30-evening-design-left-open.md`, "The app's tools and LaTeX",
   item 1). Still as recorded: the `theory` and `lean4` plugins carry the
   same `prompt` rule (`packages/texra/src/tools/registry.ts:244`,
   `packages/texra/src/tools/lean/plugin.ts:45`), the script tool lists
   every program from its `describe`
   (`packages/harness/src/tools/codemode/ScriptTool.ts:352`), and the
   program tool has none
   (`packages/harness/src/agent/runtime/delegation/ProgramTool.ts:44`).
   What this pass found: giving the program tool a `describe` is not a
   change to the tool alone. `describedAtFreeze`
   (`packages/harness/src/agent/runtime/loop/step.ts:191-198`) leaves every
   tool that has a `describe` out of the declarations the script tool
   renders, which is how the script tool keeps itself out of its own list;
   a `describe` on the program tool would drop `program()` from the
   script's declared globals too. Proposed: the filter names the script
   tool (`SCRIPT_TOOL_NAME`) rather than "has a `describe`", the program
   tool renders the programs list from its own `describe`, the script
   tool's description stops listing them (each list once, on the tool that
   starts them), and the two plugins' `prompt` sections go. It changes two
   tools' descriptions and drops two prompt sections, and the filter is in
   the run loop's step module, which another worker held tonight.
2. **A background child's receipt says a person approved it when nobody
   was asked.** The receipt reads `Approval: user-approved` whenever the
   decision's `childApproval` is `inherit`
   (`packages/harness/src/agent/runtime/delegation/AgentTool.ts:519`), but
   `requestDelegationProposal` returns `inherit` also for a delegation the
   policy approves unasked (`answer === 'ask'` with no hook,
   `packages/harness/src/agent/runtime/delegation/proposalFlow.ts:167`)
   and for one a plugin's program starts (`:159`). Proposed: the decision
   says who answered (a person, the policy, a bypass grant), the receipt
   reads that, and `inherit` keeps meaning only "no grant of its own". It
   changes what the model reads back from a background `agent` call.
3. **The awaited wait's time limit is applied by each caller.**
   `withinTime` wraps the wait at three sites (`AgentTool.ts:536`,
   `agentChild.ts:293` for a resumed child,
   `packages/harness/src/tools/codemode/SelfTool.ts:165`), though the limit
   is the wait's by its own comment. Proposed: `executeSubagentInBand` and
   `resumeSubagentInBand` take the call's `timeoutMs` and apply it around
   their wait, and `withinTime` and `AgentTimedOut` become file-local in
   `childLaunch.ts` beside `failedResult`. Held back: `self()` builds its
   fork seed (`forkSeed`, `SelfTool.ts:171`) inside the timed effect today,
   so moving the limit to the wait stops counting that read against the
   call's `timeoutMs`, a timing change, however small, to decide.
4. **A process child's parent edge is built apart from every other
   child's.** `launchProcessChild` writes `{ id, call: { callId, card,
   awaited: false } }` itself, reading the call id from `ToolContext`
   (`packages/harness/src/agent/runtime/processRun.ts:195`), where the
   native launches take `childOf`
   (`packages/harness/src/agent/runtime/delegation/childLaunch.ts`).
   Proposed: `launchProcessChild` takes the edge and its callers pass
   `childOf(call, false)`. Held back: `childOf` lives in `childLaunch.ts`,
   which imports `executeAgent`; importing it from `processRun.ts` and
   `ToolServices.ts` closes an import cycle through the run loop, so the
   edge builder would first move to a module below both
   (`shared/session/runFacts.ts`, beside `RegisterRunOptions`).
   Landed 2026-12-02: `childOf` is in `shared/session/runFacts.ts`, and
   `launchProcessChild` takes the edge: the background shell passes
   `childOf(call, false)`, and the plugin door reads the call id from the
   call's `ToolContext` for it.
5. **An installed plugin's agent is found by reading every plugin's agent
   files.** `pluginAgent` reads the agents of all loadable plugins and then
   looks one name up
   (`packages/harness/src/agent/runtime/delegation/pluginAgents.ts:193`),
   though the name already says the plugin. Proposed: read only that
   plugin's agents. It changes the "Available: ..." list in the error a
   model reads (that plugin's agents only) and stops logging other
   plugins' broken files at a launch, so it is a wording decision.

Checked and left:

- **`Launch`'s one `E` across `open`, `run` and `end`**
  (`packages/harness/src/agent/runtime/runRegistry.ts:199`, item 1 of the
  2026-11-30 note's "The run program's failures"): still a change to the
  registry's launch protocol (its `leave` answering the launcher from the
  opening's own cause), so `launchProcessChild` and `endProcessChild` keep
  reading `Error` through it.
- **A thrown process turn's delivery** (`ProcessTurn.reportError`, built by
  `bash.ts:254`, `agentCliShared.ts:306` and the suite) repeats each
  driver's family and attributes. Building it in `processRun.ts` needs
  both on `ProcessChildLaunch`, two fields for one member: no fewer
  elements.
- **The approved proposal less its display fields** (`task`, `script`,
  `options`) is destructured in both the agent and the task tool
  (`AgentTool.ts:480`, `TaskTool.ts:133`). Returning it stripped from
  `decideDelegation` moves the destructure without deleting a decision.
- **`awaitChildRun` over `childRunEnd`** (`childLaunch.ts`): folding the
  permit into the wait's `Effect.fn` leaves a parameter its body never
  reads; two short functions read better.
- **`programRun.ts`, `pluginPrograms.ts`, `ownPrograms.ts` and the code
  sandbox**: one table of programs by origin, one header reader shared
  with native entries, Effect queues and a `FiberSet` for the sandbox's
  calls. Nothing decided twice.

## Session storage

Scope: the session database (`packages/harness/src/controllers/session/`:
the row codec, the row reader, the database layer, the projections and the
current values), the row registry and format gate
(`packages/harness/src/shared/schemas/rowVersions.ts`), plugin facts, and the
trace document reader (`packages/harness/src/shared/schemas/traceDocument.ts`).
Read against `main` at `ade3cdb`.

What landed: each plugin declares the fact kinds it retired
(`Plugin.retiredFactKinds`), so the harness's `RETIRED_PLUGIN_FACTS` and its
app names went; the row codec names the `stored_kind` entries each write records
(the database layer no longer reads a plugin fact's payload); the earlier-run
floors are stated where `EARLIER_RUNS` binds them; the request and follow-up
pairs share one listing class. No row version, store stamp or file name
changed.

### 0. Find the runs holding an earlier build's plugin fact in one query

On a run's first strict read the reader pulls every plugin-fact row's
payload into TypeScript (`RUN_PLUGIN_FACTS`), parses each header
(`decodeFactHeader`) and asks `factKindOf`, gated by `floored`
(`packages/harness/src/controllers/session/rowReader.ts`). One SQL query
built like `EARLIER_RUNS`, binding `[plugin/kind, floor]` pairs (a retired
kind at `MAX_SAFE_INTEGER`, kinds still at version 1 skipped) and guarding
malformed payloads with `json_valid` and `json_type`, would return each
run's first such fact and delete the parse, the gate and the second loop.
It was written and checked against sample rows on `node:sqlite`, but no
suite covers the scan, so it was held back from the PR: land it with a
reader test over an earlier, current, newer, retired and malformed fact.

Landed 2026-12-02: `earlierFactRuns` (`rowCodec.ts`) is that query, read
by the reader's scan beside `EARLIER_RUNS`; `RUN_PLUGIN_FACTS`,
`decodeFactHeader`, `floored` and the second loop are gone, and
`factKindOf` is `decodeRow`'s alone. The reader test in
`packages/harness/test/controllers/session/rowCodec.vitest.ts` was written
against the TypeScript scan first.

### 1. The aggregate `kind` column only ever holds `run`

Every aggregate this build writes is a run (`aggregateColumns`,
`packages/harness/src/controllers/session/rowCodec.ts:108`), but
`event_sequence` keeps a `(kind, logical_id)` key so an earlier build's
plugin aggregate can be found and refused. The dimension is paid for at
every read and write: `EVENT_COLUMNS` selects it (`rowCodec.ts:78`), the
codec refuses any other kind (`rowCodec.ts:344`), `EARLIER_AGGREGATE_PARENTS`
exists only for it (`rowCodec.ts:211`), the reader and the projection
catch-up skip it (`rowReader.ts:248`, `:285`, `:306`;
`projections.ts:368`), and every statement keyed by a run binds `'run'`
beside its id (`AGGREGATE`, `rowReader.ts:50`; `READ_RUN_RECORD`,
`rowReader.ts:89`; `AGGREGATE_LIST`, `NEXT_SEQ`, the deletion statements and
`typedRows`, `databaseLayer.ts:135`, `:298`, `:327`, `:351`). About forty
sites in the area.

Proposed: drop `kind` from `event_sequence` (the key becomes `logical_id`),
with `aggregateColumns`, `aggregateList`, `EARLIER_AGGREGATE_PARENTS`, the
three `kind !== 'run'` branches and the `kind` column of `RowSchema`. That is
a DDL change, so it needs a `PROJECT_SCHEMA` stamp bump
(`storeSchema.ts:184`), after which every store written on `main` today
fails its open with "move it away"; or a new file name
(`PROJECT_STORE_FORMAT`, `packages/harness/src/utils/system/appNamespace.ts:15`),
which leaves today's store beside the new one unread. Either is a stored
format change for every current user of `main`, so it needs the owner's
call on whether those stores may be left behind before 1.0 freezes the
format (`config/storage/frozen/` does not exist yet, so nothing is
released).

### 2. A damaged `run.start` is read as a made-up one

`bareStart` (`rowReader.ts:305`) answers a `run.start` that does not decode
with a synthesized row (`identity: { kind: 'agent', agent: 'unknown' }`, no
parent, no grants) so its run still lists; the run is also marked
`damaged`. The listing then shows values no row holds. Proposed: the view
lists a run the reader found unopenable from `damaged` alone
(`ExistenceReconciliation.unreadable`, which every read already carries)
and `bareStart` goes. That moves the existence of an unreadable run into the
view's update (`packages/harness/src/shared/session/sessionViewUpdate.ts`),
which creates a run only from its `run.start`, so it needs a pass over the
view's run construction and the hosts' run cards first.

### 3. A blob that does not inflate is reported as missing

Landed 2026-12-02: `Blobs` holds each digest's string or why it does not
read, so the row's damage and the `blobs` read name the cause (`blobText`,
`rowCodec.ts`).

The reader's batch inflate (`inflated`, `rowReader.ts:202`) drops a blob
whose bytes do not decompress or do not hash to their digest
(`catch { continue; }`); the row naming it then fails as "Blob … is
missing" (`parseData`, `rowCodec.ts`), and `blobs` says the store "holds no
readable blob". The run is marked damaged either way, but the warning names
the wrong cause. Proposed: keep each digest's inflate failure beside the
texts and let the row's damage name it. Left because it changes the
`Blobs` reader the codec takes, for a message.

### Checked and left

- **`STORE-fact-version-one-reader`** (`.agents/docs/refuted-candidates.json`)
  still holds after the retired-kinds change: the store answers with typed
  errors carrying a commit, the trace import throws one message per case.
- **`AgentConfigSchema`'s decoding defaults** (`system`, `tools`,
  `instruction` and the three file lists,
  `packages/harness/src/shared/schemas/agentConfig.ts`,
  `fileFields.ts`) on the persisted `run.config` row. They fill an absent
  field of a launch input (five launch sites decode with them); a stored row
  always carries every field, since the encoded type requires them, and a
  row from before them is below its kind's version and refused before it
  decodes. No corruption reads as a default.
- **`readableVersion` and `rowRefusal`** (`rowCodec.ts`) both read
  `ROW_KINDS` and `RETIRED_ROW_KINDS`, but answer different questions: the
  highest version the gate lets a store hold, and what one row's version
  means. A shared reader would return a standing both switch over again.
- **`UPSERT_KINDS`** stays one statement for the two writers of
  `stored_kind` (a batch of rows and a current-value write); each now binds
  what the codec names.
- **`listingKeyOf`'s `usage` key**
  (`packages/harness/src/shared/schemas/sessionEvent.ts:458`): the view's key
  for a run's spend, which the listing projector does not take (spend is
  `run_usage`'s).
- **`PRIOR_COLUMN`** (`projections.ts`) has one entry, `run_usage`; the
  generic prior read is three lines and both projectors share the catch-up
  loop that calls it.
- **The trace viewer's retired kinds.** It passes the theory plugin's list
  (`THEORY_RETIRED_FACT_KINDS`, `packages/texra/src/tools/theory/programs.ts`)
  to `readTraceFacts`, since it loads no plugin table; a second app plugin
  that retires a kind adds its list there.
