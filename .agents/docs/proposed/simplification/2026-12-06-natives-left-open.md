# Natives: what the 2026-12-06 sweep left open

Date: 2026-12-06

Status: proposed

## Effect in the app and harness

Read: `packages/texra/src` (outside `ui/`) and `packages/harness/src` for
caches, registries, locks, reference counts and expiry written by hand where
`Cache`, `RcMap`, `ScopedCache` or `withPerKeyLane` would do, with every
reader grepped. Started from the agent plugin items in
[`2026-12-05-app-left-open.md`](2026-12-05-app-left-open.md).

### Landed

- The Claude Code and Codex binary lookups (`CliBinaries`) and the Codex
  effort probe (`CodexRouteEfforts`) are Effect `Cache`s served by their
  plugins' `processLayer`; `definePlugin` types the process layer's and the
  session layer's services apart, so one plugin can have both.
- A Codex launch whose SDK import, binary lookup or client construction
  fails ends with a `ToolError`, as a Claude Code launch does, instead of a
  defect.

### Open

1. **A card opened while its tool runs loses the log's summary and
   output.** `TraceEmitter.openToolCard`
   (`packages/harness/src/agent/trace/TraceEmitter.ts:127`) emits a
   `tool.start` with the tool name, input and card only
   (`packages/harness/src/shared/schemas/traceEvent.ts:63`), and the
   transcript builds the open card from those alone
   (`packages/harness/src/shared/session/transcriptUpdate.ts:132`); a log's
   `summary` and `output` arrive with its first `tool.end`.
   `ClaudeBackgroundTaskTracker.replace`
   (`packages/texra/src/tools/agentCli/claudeAgentBackgroundTasks.ts:44`)
   works around it by updating its card with the log it opened it with, so
   the first snapshot's task list shows; the Codex item cards
   (`packages/texra/src/tools/agentCli/codex.ts:473`) and Claude Code's tool
   cards (`packages/texra/src/tools/agentCli/claudeAgent.ts:514`) show no
   summary or output until their next event. Proposed: `openToolCard` states
   an in-progress log's summary and output when it opens the card; the
   tracker is then a one-card `StreamedToolCards` (open or update; close
   with "No Claude background tasks remain"; close with "Claude session
   ended" in the turn's `ensuring`, since the card set's scope would fail
   it). Left: the tracker's own replacement drops the update the projection
   reads (`transcriptUpdate.ts:179` takes the in-progress `tool.end`'s log),
   and the general fix changes the events every streamed card writes:
   either a field on `tool.start` (a stored row) or one more event for
   every card opened in progress, which needs a decision first.

### Checked and left

- `FoundTools` (`packages/texra/src/utils/system/binaryResolver.ts:63`): a
  bounded `lru-cache` (a dependency the app already has), a miss not kept.
  `findCommand` reads it from probes, LaTeX builds and Lean, which no one
  plugin layer serves, so a `Cache` would need a process service every
  caller provides; concurrent misses at most run the same lookup twice.
- `FoundImageTool` was removed on 2026-12-08. Its answer depended on the
  project's environment (a project's `.env` and command directories decide
  which converter is on PATH), so one process-wide answer was wrong for the
  next project. `detectImageTool`
  (`packages/harness/src/utils/files/mediaConversion.ts`) now probes on each
  call.
- `HttpAgents`
  (`packages/harness/src/platform/defaults/longRunningModelTransport.ts:46`):
  a synchronous memo of a synchronous constructor, with nothing between
  the read and the write to deduplicate.
- `ContentHashes` (`packages/harness/src/common/plugins/pluginDigest.ts:47`):
  a bounded memo of file hashes by stat identity inside the digest's own
  walk, not a shared lookup.
- `makeRetryGate`'s routes
  (`packages/harness/src/agent/runtime/ModelRetryGate.ts:221`): each route's
  breaker state, not a cache.
- `decideVerdicts`' reads (`packages/harness/src/model/computeModelOptions.ts:189`):
  `Effect.cached` per provider within one call already.
- The keyed lanes (`lakeCommands.ts`, `sessionLayer.ts` `rootLanes`,
  `fileWriteLane.ts`, `fileSecrets.ts`) are refused in
  `.agents/docs/refuted-candidates.json` (`M7-file-lanes-as-references`,
  `LEAN-lake-lane-server-semaphore`); `settingsViewBody.ts:278` and
  `leanServer.ts:442` are `withPerKeyLane` already.
- `PlanQuotas`, the plugin catalog and the code sandbox use
  `Cache.makeWith` and `Effect.cachedWithTTL` already.

## SQLite

The places TeXRA reads its SQLite stores (the project store's
`packages/harness/src/controllers/session/` modules, the session log and
run history readers in `packages/harness/src/shared/session/`, the global
store's current values and input history, and the app and host code that
reads them), looked at for work done in JavaScript that SQLite already
does. The store itself is already SQL-native: batched `json_each`
parameters, `ON CONFLICT` upserts, `RETURNING` ordinals, `BEGIN IMMEDIATE`
through the client's transaction, the listing and spend projections, and
prepared statements cached by the driver (`@effect/sql-sqlite-node`'s
prepare cache, keyed by statement text, which `sql.unsafe` goes through).
What it found was in the readers above it.

Landed:

- A run history read up to a seq stops there in SQL: `SessionLog.history`
  takes `through` and hands it to `readAggregate`'s `toSeq`, where
  `RunHistory.load` read the whole history and filtered `seq <= through`
  in JavaScript (a fork's cut search did that once per candidate).
- A run's end reads its history once (`rowsOf`,
  `packages/harness/src/agent/storage/runOwnership.ts`): the lifecycle
  rows are history rows, so the `lifecycle` read and its second statement
  are gone.
- `SessionLog.runRows` hands the rows SQL selected by kind to the read's
  fold; `foldRunRows`, which filtered them by the same kinds again, is
  deleted.
- The run listing reads each run's `run.config` from the listing
  (`READ_LISTED_CONFIGS`, `SessionLog.configs`), not the whole listing a
  second time (item 3 of the 2026-12-05 evening note's "Reading a session
  back", its `listRuns` half).

Open:

1. **The cold listing decodes rows it then drops.** `readListing`
   (`packages/harness/src/controllers/session/databaseLayer.ts:532`,
   filter at `:535`) selects every `listing_entry` row and keeps the
   display rows in JavaScript: `run.report`, `process.exit` and
   `followup.closed` are listed kinds that are not display rows, so every
   cold read decodes them (a report's blob inflated) to drop them. A
   `WHERE e.type IN (…display kinds…)` would not read them, but a wide
   read is also how the listing meets a damaged row and marks its run
   unreadable (`rowReader.ts`, `mark`): a report damaged after the
   projection read it would no longer mark its run in a cold view. And
   the run's `unread` listing row (`UNREAD_KEY`) can be of any kind, so
   the JavaScript filter would stay beside the SQL one for it. Needs a
   decision on whether damage is found by the listing at all.
2. **The history query store reads whole histories for four kinds.**
   `HistoryQuery.feed`
   (`packages/harness/src/agent/runtime/historyQuery/HistoryQuery.ts:422`)
   reads every run-state row of each run (`context.blob`, `tools.offered`,
   positions, requests, hook outcomes) and `callWrites` uses only
   `model.message`, `script.call`, `tool.intent` and `tool.result`; rows
   past the query's commit are read and dropped at `:435`. Reading those
   four kinds through `readAggregate` would skip the rest, but the read is
   strict: today a damaged row of any history kind marks the run's calls
   missing in the store's `runs` table, which a four-kind read would no
   longer meet. The commit bound needs a `commit` column bound on the
   aggregate read. Same decision as item 1.
3. **Whether a request is open is answered from all its run's requests.**
   `decide` (`packages/harness/src/agent/runtime/requests.ts:394`) and
   `decideUnder` (`packages/harness/src/agent/runtime/runGrants.ts:245`)
   read and apply every `request.opened` and `request.decided` row of the
   run, inside the write transaction, to ask whether one request is still
   open. The listing projection already holds that answer: a request's
   `request/<id>` key exists exactly while it is open (`pendingKeyOf`,
   deleted when its decision lands), so one point read of
   `listing_entry` would do. It adds a read to `SessionLog` and
   `Database` and deletes none (the `requests` read stays for
   `AgentTool` and `approvalsUnder`, which need the requests' payloads),
   and it gives up the fold's contradiction check on corrupt history.
4. **`texra history list` replays the view a third time**
   (`packages/cli/src/runtime/history.ts:153`) beside `listRuns` for a
   status key; carrying the key on `AgentRunListingEntry` changes a public
   schema and the background service's wire shape.

Checked and left:

- **`listRuns` reads each run's facts** (`deriveContinuation`,
  `packages/harness/src/agent/storage/runListing.ts:52`): one indexed
  `READ_RUN_RECORD` statement per top-level run. One statement for all
  runs would need the strict per-run failure split back out in
  JavaScript, since a damaged row fails only its own run's facts; on an
  in-process driver the per-run statements cost no round trip.
- **The ancestry reads of a run's grants** (`ancestryRows`,
  `packages/harness/src/agent/runtime/runGrants.ts:218`) read the facts of
  each ancestor in turn; a recursive CTE could name the ancestors, but
  each facts read is a decode of that run's record rows either way.
- **`Session.records` reads a run's facts once per field**
  (`packages/harness/src/effect/sessionReads.ts:193`, `:194`): each field
  is its own public read; the CLI details view composes several, and
  each is one indexed statement.
- **The subscribed aggregates' rows at a view's replay**
  (`packages/harness/src/controllers/session/sessionInputsLayer.ts:170`)
  are one `readDisplayAggregate` per subscription; a view subscribes to
  the few runs a window shows, and one statement over a `json_each` list
  of `(run, fromSeq)` pairs would add a statement beside the one
  `display` still needs.
- **A removed run's display read** (`sessionStore.ts:226`) reads its rows
  and returns none when the last is its deletion marker; markers are
  collected soon after they commit, so the case is rare.
- **The deletion collector's type check**
  (`packages/harness/src/controllers/session/deletionCleanup.ts:157`)
  narrows rows SQL selected as `run.removed`; typing `deletions.pending`
  as markers moves the same check into the store.
- **A display page keeps the deletion markers it saw**
  (`databaseLayer.ts:516`): it reads every pending marker at each page and
  merges them in JavaScript on purpose, so a marker collected between two
  page snapshots is still delivered.
- **One blob insert per blob** (`databaseLayer.ts:452`): blob values are
  bytes, which a `json_each` array cannot carry without hex encoding, and
  a row brings few.
- **The spend projection reads its prior row per priced event**
  (`projections.ts:326`): the sum is `sumUsageStats` over the usage
  record's fields, not a SQL aggregate.
- **The desktop's project lists** (`DESKTOP_PROJECTS`,
  `packages/desktop/src/main/desktopProjectRecords.ts`) are two arrays in
  one current value so one write changes both; the recent list is capped
  at ten. Rows per project would need a schema stamp bump for no read
  that filters them.
