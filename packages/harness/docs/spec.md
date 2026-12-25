# The durable protocol

This document specifies the durable protocol of `@texra-ai/worldline`: what the
session store guarantees, what a run writes and when, how a run continues from
its rows, and what survives a crash. It describes the code as it is. It does not
describe planned behavior.

For a walkthrough with code, read
[Saved runs, resume and approvals](https://texra.ai/api/durable-protocol) first.

## Conventions

The key words MUST, MUST NOT, SHALL, SHALL NOT and MAY are used as in RFC 2119,
and only in capitals. Every sentence that uses one cites the code that enforces
it, as `path#name`. The name is a declaration or other text the file holds
verbatim: a quoted literal, as in
`agent/runtime/loop/toolCall.ts#'tool.intent'`, a test title, or the
opening words of a message. A citation with no path names text in the file
cited last.

The cited files are in the
[repository](https://github.com/LionSR/TeXRA), not in the npm package, which
holds the built code and this document. Paths are relative to
`packages/harness/src/` unless they start with `src/test-kernel/` (the
repository's test suite), `packages/` or `.agents/` (the repository's design
notes). `scripts/check-guidance-refs.mjs` fails a citation whose file is missing
or does not hold its name. It cannot tell that the named code still does what
the sentence says, so a change to cited code updates the citation.

"The store" is the session database. "A row" is one record of its `event` table;
its kind is its `type` column.

## 1. Terms

- **Process**: One OS process. A project store is held by one at a time
  (section 7).
- **Storage root**: One directory holding one store file.
- **Session**: The process's handle on one storage root: its store connection,
  its one publisher, its fold and its live runs.
- **Aggregate**: A keyed sequence of rows. Every aggregate is a run's, keyed
  by its run id (`controllers/session/storeSchema.ts#PROJECT_TABLES`).
- **Run**: One `run` aggregate. It exists while its `run.start` row exists and
  no `run.removed` has closed it
  (`controllers/session/databaseLayer.ts#START_SEQUENCE`,
  `#closeDependents`).
- **Turn**: One loop cycle, from `turn.begin` to the `waiting` it ends at; usually
  one input answered by the model, but a script's handed-down call or a failed
  or cancelled invocation ends a turn with no answer
  (`agent/runtime/loop/runLoop.ts#runTurn`, `#loopBody`).
- **Invocation**: One model call of a turn, a compaction summary or a helper,
  identified by `invocationId`; a helper's invocation lives in memory only and
  records no rows (`shared/schemas/runHistoryEvent.ts#InvocationRefSchema`,
  `agent/runtime/run/modelCall.ts#callModel`).
- **Attempt**: One try of an invocation, numbered from 1; `attempt` grows only
  for a retry of the same invocation, and is kept in memory: only a `response`
  or an accepted operation records the attempt it came from
  (`shared/schemas/runHistoryEvent.ts#InvocationRefSchema`,
  `agent/runtime/ModelInvoker.ts#'ModelInvoker.invoke'`).
- **Step**: One model call as the loop prepares it: its offered tools and system
  text, recorded on `tools.offered` when they change
  (`agent/runtime/loop/step.ts#stepFor`).
- **Response**: One completed provider turn, committed as a `model.message`
  `response` row with a minted `responseId`
  (`shared/schemas/runHistoryEvent.ts#ResponseIdSchema`).
- **Tool call**: One local call of a response, keyed by its `callId`; a call a
  `script` call's guest issued; or a script-configured run's handed-down call,
  which its opening `model.message` `handed-down` carries
  (`shared/schemas/runHistoryEvent.ts#DispatchFactsSchema`,
  `#ScriptCallPayloadSchema`).
- **Request**: A decision that may wait on a person, naming who answers it
  (`answeredBy`): held in the memory of the process whose run asks it for as
  long as the asking call waits, and listed in the session view. Nothing of
  it is stored; its outcome reaches the model as the call's result
  (`agent/runtime/requests.ts#openRequest`,
  `agent/runtime/runGrants.ts#sessionApprovals`).
- **Fold**: `applyRunRows`, the pure function from a run's rows to the
  `RunState` the loop continues from
  (`shared/session/runState.ts#applyRunRows`).
- **Publisher**: `SessionEvents`, the one door through which a session writes
  (`agent/runtime/sessionEventsLayer.ts#sessionEventsLayer`).
- **Commit, seq**: `commit` orders rows across the store; `seq` orders rows
  within an aggregate
  (`controllers/session/storeSchema.ts#CREATE TABLE IF NOT EXISTS event`).

## 2. The store

### 2.1 One SQLite store per storage root

The store is one SQLite database per storage root. Where it is kept is the
process's `StoreDriver` (`shared/session/storeDriver.ts#StoreDriver`): SQLite
files through Node (`platform/defaults/nodeStore.ts#nodeStore`) or Bun
(`platform/defaults/bunStore.ts#bunStore`), a Cloudflare Durable Object's
database (`platform/defaults/durableObjectStore.ts#durableObjectStore`), or an
embedder's own. The tables, statements and transactions are the same on every
driver. A driver MUST be synchronous: a transaction whose body awaits nothing
finishes in the turn that began it (section 2.3).

As a file, the store is under the storage root, named for the app's
settings namespace: `<namespace>.project-v109.db` for projects and
`<namespace>.db` for application state
(`controllers/session/storeSchema.ts#storeFileName`). An ephemeral
session runs the same schema in memory
(`platform/defaults/fileStore.ts#IN_MEMORY`).

The project filename includes the physical schema version so that an incompatible
build starts beside the previous history. A project store MUST carry schema version 109 as its stamp, a file's `user_version`
(`controllers/session/storeSchema.ts#PROJECT_SCHEMA`), and the global
storage root's store, which holds current values and the input history and
no event table, version 107 (`#GLOBAL_SCHEMA`). A process gives the
schema to an unstamped store and MUST fail the open of a store stamped with a
schema other than its own, earlier or newer, writing nothing to it
(`controllers/session/storeSchema.ts#checkStamp`). A file SQLite reports
damaged at open SHALL be renamed, with its WAL and shared-memory files, to
`<file>.corrupt-<ms>`, and a fresh store opened in its place
(`platform/defaults/fileStore.ts#openFile`).

A store file runs in WAL mode with `synchronous = NORMAL` and foreign keys
on (`platform/defaults/fileStore.ts#configure`). Every transaction the
store runs MUST hold the write lock from its first statement and never upgrade a
read lock: it is the driver's own transaction, which on a file begins with
`BEGIN IMMEDIATE`
(`controllers/session/storeConnection.ts#sql.withTransaction`). File maintenance
runs outside these: the one-time `VACUUM` at setup and page reclaim in
autocommit `incremental_vacuum` steps, neither of which writes a row
(`platform/defaults/fileStore.ts#incrementalVacuum`, `#reclaim`).

### 2.2 The event table and the envelope

Rows live in one table, `event`, keyed by `commit`, unique on `(aggregate, seq)`
(`controllers/session/storeSchema.ts#CREATE TABLE IF NOT EXISTS event`). Each
row carries an envelope that the store stamps and no caller supplies:

- `commit`: SQLite `AUTOINCREMENT` key: strictly increasing across the store,
  never reused
  (`controllers/session/storeSchema.ts#CREATE TABLE IF NOT EXISTS event`).
- `seq`: Dense from 1 per aggregate (`controllers/session/databaseLayer.ts#NEXT_SEQ`).
- `at` records the wall clock in whole milliseconds, one value for a whole
  batch (`controllers/session/databaseLayer.ts#'Database.appendAll'`). The
  `turn.begin` time sets a persistent ChatGPT turn's deadline, including
  across a resume (`agent/runtime/modelAccess/ModelAccess.ts#subscriptionDeadline`).
  Only `seq` and `commit` determine order.

The first row of a `run` aggregate MUST be its `run.start`, and seq 1 MUST NOT
hold any other row
(`controllers/session/databaseLayer.ts#START_SEQUENCE`, `#NEXT_SEQ`).
A child's `run.start` MUST name an open parent; the store stamps the parent's
incarnation `uid` in the child's creation transaction
(`controllers/session/databaseLayer.ts#Child creation requires an open parent`). A
`run.removed` row closes its aggregate and every dependent, and a row MUST NOT
be appended to a closed aggregate
(`controllers/session/databaseLayer.ts#closeDependents`, `#NEXT_SEQ`).

A payload string of 4096 or more characters is stored once per store as a zstd
blob under the sha256 of its JSON text; the row keeps a reference, and the read
verifies the digest (`controllers/session/rowCodec.ts#encodeDraft`,
`controllers/session/rowReader.ts#inflateBlob`).

### 2.3 One publisher

Every row a session writes is written by a job of the one publisher. A job
is one SQLite transaction followed by the publication of its rows, and it
SHALL run where it is called as one uninterrupted turn: the driver is
synchronous, the job awaits nothing, and the scheduler does not take the
fiber off between its steps (`agent/runtime/sessionEventsLayer.ts#commit`,
`controllers/session/storeConnection.ts#PreventSchedulerYield`). So jobs run one
at a time, the table's commit order is the order of the calls, and a job's
appends commit together or not at all
(`controllers/session/databaseLayer.ts#job`).

The publisher offers these:

- `transact(job)`: Run a job and return its value
  (`agent/runtime/sessionEventsLayer.ts#'transact'`).
- `close`: Take no publication from here on; nothing is left to wait for
  (`agent/runtime/sessionEventsLayer.ts#closed`).

A job MUST NOT open another publication; doing so is a defect
(`agent/runtime/sessionEventsLayer.ts#reentered`). A job body MUST be
database-only: what must follow its commit runs after the transaction
returns, and a body that awaited would let another job run inside its
transaction (`agent/runtime/sessionEventsLayer.ts#commit`). A job given after
close is a defect
(`agent/runtime/sessionEventsLayer.ts#'Session publication after the session events closed'`),
except a run's trace row, which is not written: the first one says so
(`controllers/session/runTrace.ts#warnClosed`).

Once a job's transaction commits, the publisher SHALL keep what the job
wrote, from memory, for the session's readers, one entry per job in commit
order: its display rows as a display read of the same commits returns them,
the commit before it and the commit it reached
(`agent/runtime/sessionEventsLayer.ts#publish`,
`controllers/session/databaseLayer.ts#displayRows`). Nothing in the session reads
its own writes back to learn what it committed. The publisher MUST NOT wait
for a reader: it keeps a bounded number of commits
(`agent/runtime/sessionEventsLayer.ts#KEPT_COMMITS`) and signals each reader
when the facts it reads change. A view reads local state and the live text
of its selected runs. A reader of committed rows wakes only on a commit
(`agent/runtime/sessionEventsLayer.ts#changed`).
Readers MUST still receive the rows preceding that bound. The publisher
supplies a complete interval from memory when it can. A reader fills any
gap from storage (`agent/runtime/sessionEventsLayer.ts#recentRows`,
`#batches`). A reader takes the rows, the live text and the local facts
in one step, so they agree.

A live view applies a whole batch before publishing its listing and the
selected transcripts. A slow consumer of snapshots may skip intermediate
states. A change to the cursor alone wakes commit waiters. A transcript
change leaves the listing intact unless a summary changes too
(`shared/session/sessionViews.ts#observeSession`).
A view switching transcripts at a retained commit first reads the selected
transcripts through that commit. It then applies all later changes from the
publisher, in order. A new view starts with the listing. After a gap in
transcript output alone a view reads the selected transcripts through the
current commit. A continuing reader needs only the rows after its previous
commit. After a gap that may include a listing change the view
reads the listing and selected transcripts from one snapshot. The listing
names every surviving run and pending delivery. It also includes the latest
consumption since the reader's last commit for each run's activity time.
A new start under an old id invalidates the previous transcript position
(`controllers/session/sessionViewLayer.ts#readReplay`,
`controllers/session/rowReader.ts#READ_LISTING`,
`shared/session/sessionViewUpdate.ts#applyInput`).
Each projection records the versions of the event kinds it reads. On open
the store rebuilds projections whose inputs or own versions changed and
catches up the rest. Each append updates them in its own transaction
(`controllers/session/databaseLayer.ts#upkeep.catchUp`,
`controllers/session/projections.ts#follow`).
For each launch and terminal result, the listing stores the display fields
under the event's commit in `run_display`. A new write and a rebuild use
the same two functions (`controllers/session/rowCodec.ts#listedConfig`,
`#listedEnd`). A reader that needs the full record looks up the original
event by its run, commit, sequence and kind.
The usage projection indexes requests, calls and charges by commit in
`model_activity`. A trace skips messages added only to the model's context.
An activation's result counts its charges in sequence order, including
standalone `usage` rows from external agents, then its title if priced.
A program also counts the children it started during that
activation, newest first, through the program's end. The order fixes
floating-point rounding. Each charge interval ends at a particular
`run.end` commit so a reused id cannot bring in another run's charges
(`agent/storage/runOwnership.ts#readActivationResult`,
`controllers/session/databaseLayer.ts#spend`).
The conversation projection records each message's position and source
commit in `conversation_part`. The transcript reducer decides which slots a
row changes. A tool keeps its first position, with room for its result
immediately after it, even when calls finish in the opposite order. A wait
or an end can cut the call, and a resume can reopen it. The full export,
a page and a history preview use this same order. Only the selected
commits supply message bodies (`controllers/session/conversation.ts`).
A position counts once it has a role. For each run, `conversation_counts`
records two totals before each block of at most 128 commits. Exports and
numbered previews count all messages. Display pages (`session.readMessages`)
exclude provider reasoning from both the total and the offset. SQLite counts
both in one pass over the preceding block.
A page starts in the block containing its first message. For display,
SQLite merges the visible roles in position order using the existing
reply index, so a page can skip a long gap of hidden messages.
For display and preview SQLite selects the answer parts of a response
before the reader loads linked text. An export retains the full response.
A preview counts
from the start of the selected message's block, and the total count uses
the last block. If an earlier result appears or disappears, only the counts
for later blocks change.
When several projections need the same interval on open, they read and
decode its events together. If a reader encounters a damaged event or
missing inline text, the store rebuilds the affected runs' projections
from their readable events. A conversation read repeats its selection
once with the corrected counts in the same transaction. An unexplained
missing source remains an error (`controllers/session/projections.ts#repair`,
`controllers/session/conversation.ts#indexed`).
If a new write restores text
missing from an older row, the new row is readable at once. The older row
rejoins the history on the next open, when all readers start together.
This keeps a running session's usage, inbox and transcript consistent
with its previously observed events. Ordinary deletion removes the
aggregate and its derived records together (`controllers/session/storeSchema.ts`).
The results projection indexes only calls with a reuse key or edited files.
A script looks up prior answers by key within its launch group. Listing
edited files reads their paths without fetching tool output
(`controllers/session/databaseLayer.ts#reusable`, `#workspaceFiles`).

Above the publisher, the session's own door (`SessionLog.transact`) SHALL return
only after the session's view has applied every commit the job made
(`controllers/session/sessionStore.ts#view.reader.applied`).
A trace row emitted on its own reaches the publisher through
`SessionLog.publish` (`shared/session/sessionLog.ts#SessionLogShape`). A call's
card is no row of its own: a display read shows the row that issued the call
and its `tool.result` as it (`controllers/session/rowReader.ts#callCard`), and a
model's text is its `response` (`controllers/session/rowReader.ts#responseRow`).
The host receives file edits and run failures in commit order
(`shared/session/sessionEvents.ts#noticeOf`). A result waits until the
view has applied its end and the host has handled the notices through
that commit. `SessionLog.drained` waits through the latest write at the
time of the call (`controllers/session/sessionStore.ts#shown`).

### 2.4 Row versions

Each row kind carries its own version
(`shared/schemas/rowVersions.ts#ROW_KINDS`). A row MUST be written at its kind's
current version (`controllers/session/rowCodec.ts#encodeDraft`) and is
read at that version only. A plugin's fact kind versions its own `value` the
same way (`tools/plugins.ts#FactKind`, `controllers/session/rowCodec.ts#decodeRow`).
When an older build's row would read incorrectly, bump the kind's version.
Stored rows are never converted.

The listing MUST index the latest structurally valid `plugin.fact` for each
run, plugin and kind, both on append and on rebuild. The store checks the
row version, envelope and linked text before indexing
(`controllers/session/rowCodec.ts#decodeStoredRow`). Only the process reading
the fact applies its plugin's schema and version. Skipping a value cannot
remove its index entry or bring back an earlier value.

A fork and a script's `self()` use the same rule at the selected sequence
(`controllers/session/rowReader.ts#pluginFactsAt`). For each registered kind,
the fork copies the newest structurally valid row through that sequence
only if the plugin reads it. Later rows have no effect on that choice.

A stored row this build cannot read is skipped
(`controllers/session/rowCodec.ts#decodeRow`): a kind it lacks, another
version (lower or higher), or a payload or blob that does not decode. The reader logs one warning per kind
and reason and returns the rest. A skipped `run.start` reads as a
bare one of `unknown` identity, so its run still lists
(`controllers/session/rowReader.ts#bareStart`). A skipped `approval.policy`
reads as one that grants nothing and limits the run to `ask`
(`controllers/session/rowReader.ts#strictestPolicy`): the grants it replaced
MUST NOT stand again. A run with an unreadable row its state is rebuilt from still
lists and shows the others, but MUST NOT resume or fork
(`shared/session/runHistory.ts#unusableRows`): it would go on without what the
row said. From the first release on, a change to
such a kind MUST only add optional fields
(`shared/schemas/rowVersions.ts#ROW_KINDS`).

If no loaded plugin registers a fact kind, the reader keeps the value as
written and marks it `unavailable`. Resume fails with `pluginUnavailable`,
naming the plugin, fact kind and stored fact version
(`shared/schemas/rowVersions.ts#unavailableFactReason`,
`agent/storage/continuation.ts#'pluginUnavailable'`). Only the schema stamp
can prevent opening the whole store (section 7).

## 3. Row kinds

The vocabulary is one Effect Schema union, `SessionRowDraftSchema`, built
from three groups (`shared/schemas/sessionEvent.ts#SessionRowDraftSchema`).
The groups below follow it. A "folded" kind is one `applyRunRows` reads
(`shared/session/runState.ts#ROW_HANDLERS`,
`shared/session/turnRowHandlers.ts#TURN_ROW_HANDLERS`); the fold's reader
selects only those kinds, and a row of any other kind is refused
(`shared/session/runState.ts#RUN_STATE_ROW_TYPES`, `#applyRow`).

### 3.1 Run history rows (private to the runtime)

The run history reads the original rows. The usage projection sums the
charges on each response, compaction and model-generated title
(`shared/schemas/sessionEvent.ts#pricedUsage`). A compaction contributes
only its charge to a display, so reopening a transcript reads that charge
from `model_activity` without loading the summary or the retained messages.

The display reader emits a `tool.start` for each call in a `response`,
`handed-down` or `script.call` row. It emits a `tool.end` for the corresponding
`tool.result` (`controllers/session/rowReader.ts#callCard`) and a `usage` row
for each charge (`controllers/session/databaseLayer.ts#shownOver`). Each
display row has the sequence and commit of its single source row, so a
page can end after any stored row (`controllers/session/databaseLayer.ts#DISPLAY_PAGE_END`).
The private rows themselves are never sent to a renderer
(`shared/schemas/sessionEvent.ts#isDisplayRow`).

- `model.message` (folded: yes): One arm per invocation fact: `accepted`,
  `retired`, `response`, `handed-down`, `append` (`shared/schemas/runHistoryEvent.ts#ModelMessagePayloadSchema`).
- `context.edit` (folded: yes): Replaces messages `[from, to)` of the model's
  view; cause `compaction` (a summary), `edit` or `fork`
  (`shared/schemas/runHistoryEvent.ts#ContextEditPayloadSchema`). An `edit`
  is a replacement the agent wrote with its `context` tool, whose executed
  result records it (`contextEdit`, `shared/schemas/toolResult.ts#ContextReplaceSchema`),
  which the run state keeps waiting (`shared/session/runFacts.ts#resultFacts`) until the
  loop writes the edit at the next request boundary
  (`agent/runtime/run/compaction.ts#agentEditsAtBoundary`). Each agent edit
  takes its request off the state, highest range first, so a resume applies
  each exactly once.
- `tool.intent` (folded: yes): The point after which a call's body may have run;
  it commits just before the body starts, so it does not prove the body ran,
  and once per call. It names the call (its origin and id) and nothing else
  (`shared/schemas/runHistoryEvent.ts#ToolIntentPayloadSchema`,
  `agent/runtime/loop/toolCall.ts#bodyStarts`).
- `script.call` (folded: yes): A call a `script` guest issued, with its
  arguments, under the script's stage (`stageId`), committed with the call's
  first row (`shared/schemas/runHistoryEvent.ts#ScriptCallPayloadSchema`).
- `tool.result` (folded: yes): A call's one settlement and its disposition,
  naming the card it closes, or none
  (`shared/schemas/runHistoryEvent.ts#ToolResultPayloadSchema`).
- `tools.offered` (folded: yes): The step's offered tools, skills, system
  text and prompt context, when they changed
  (`shared/schemas/offeredTools.ts#ToolsOfferedPayloadSchema`). Each plugin
  prompt receives its own copy of the tool names. A throw or a non-string
  result MUST fail the step before it records the offer. An empty string
  contributes no section. A program or background script runs its call
  without rendering plugin prompts. When a section changes or disappears, the update
  withdraws its earlier opening line once before stating any new text. It
  repeats every surviving section that shared that line
  (`agent/prompt/PromptBuilder.ts#promptLines`).
  The opening script declaration lists visible modules and launchable programs. Until
  compaction a change to those lists, including a revised program description,
  reaches the model in a system message after the cached prefix. The step
  reads module source for execution. The history keeps the listing the
  model saw, with no copy of that source. A response can launch only
  plugin programs the step offered, even when reusing a result. A resumed
  response can import or launch a plugin module only at the revision
  recorded for its specifier. For listed and native plugins this covers
  their modules and program declarations. Native entries also include
  the trust digest they loaded under. Installed program files use their
  plugin's trust digest. A missing or different revision
  withholds the module. A call also checks an installed file's revision
  before reuse or launch, including a background launch. An agent's
  own programs have a display limit that does not restrict calls.
  A model switch before dispatch leaves the step's offer in force for
  the calls in that response.
  A named plugin agent must appear in this step's delegation list before
  the call can launch it or reuse a result. Its plugin must still load
  when the call resolves the name. The recorded revision covers the
  plugin's trust decision and the agent definition read for the offer.
  A missing or different revision blocks the call, including on resume.
  A named agent's reuse key includes its requested name. Its system text
  and tools are checked in the revision, so a change to either returns
  `StaleResult` for the same call. A new `id` requests a new run.
- `context.blob` (folded: yes): Model-facing content stored by sha256 address
  (`shared/schemas/offeredTools.ts#ContextBlobSchema`).

No row records a hook: a hook runs when its point is reached, and what it
said is kept in memory for that point, so after a restart a point whose
effect had not committed runs its hooks again
(`agent/runtime/loop/hooks.ts#hooksAt`).

The `model.message` arms:

- `accepted`: A background operation the provider accepted, with the controls it
  was submitted with and its deadline.
- `retired`: The accepted operation is not observed again: a user stop the
  provider confirmed cancelled it, or observing it failed.
- `response`: The completed turn, its dispatch facts per call and its priced
  usage.
- `handed-down`: The one call a script's run opens on; no model made it.
- `append`: Messages added to history; with `sourceResponse`, the tool group
  that delivers a response.

### 3.2 Run records (private to the runtime)

`run.report` holds the run's report, typed (a child's delivery, written with
its `run.end`, which also carries how a process run's command exited, and
rendered as its envelope when read)
(`shared/schemas/sessionEvent.ts#RunRecordEventDraftSchema`). No row closes a
run's input: a message is refused by what the run's rows already say, a
deletion (`run.removed`), a user's stop (`agent/followUp/Inbox.ts#queueMessage`),
or a run with nothing to continue from, which has no `run.start` or no
configuration or does not continue from its rows
(`agent/storage/continuation.ts#continuationOf`).
A run's record (`SessionLog.facts`) consists of the newest rows of its record
kinds, applied in commit order (`shared/session/runRowReads.ts#recordAfter`).
After publication the session view already holds this record. A program's
children are read from the same listing. Inside a transaction the reader
uses the listing index for a run's record, so it sees its own writes
(`controllers/session/sessionStore.ts#facts`,
`controllers/session/rowReader.ts#READ_RUN_RECORD`). A damaged start can
identify a run in history but cannot authorize a resume. A missing or
unreadable record row otherwise leaves the run readable from the remaining
rows (section 2.4).

Private reports and tool offers stay out of the listing. A reader looking
for the latest report or the current skills starts at the end of the run's
index for that row type and stops at the first readable row
(`controllers/session/rowReader.ts#READ_LAST`).

The listing keeps one entry per delivery id in `follow_up`. A reader asks
only for pending entries. A sender checks its own id, if it has one, without
reading any message bodies (`controllers/session/databaseLayer.ts#delivery`).
A consumed entry prevents a retry from queuing the message again. For work
requested by another run, the consumption commit determines which end reports
back, even if the message arrived before the previous end
(`controllers/session/rowReader.ts#READ_INBOX`,
`controllers/session/databaseLayer.ts#asking`).

A scheduled note is a message the run sends itself. After checking for a
duplicate, the inbox counts pending notes in the transaction that queues the
new one. A background script shares its parent's limit of twenty. A user's
Stop drops pending notes and prevents late sends from putting them back
before the next activation (`agent/followUp/Inbox.ts#queueMessage`).

A loop waiting for input wakes when a message is queued for that run or
its earliest scheduled note comes due. Only the run's reader delivers it.
A caller waiting for the result observes activations and ends of the same
run. Both subscribe before reading the current commit, so a write between
the initial read and the wait is visible
(`agent/runtime/sessionEventsLayer.ts#changed`).

### 3.3 Display rows (session-authored and run-authored)

Every renderer folds these
(`shared/schemas/sessionEvent.ts#DisplaySessionEventDraftSchema`; each kind is
the first argument of its `durable(...)` arm there). Kinds marked "folded" are
also read by `applyRunRows`.

- `run.start` (folded: no): The run's existence: identity, parent edge,
  provenance, launch approval policy.
- `run.activate` begins a launch or a resume. Its commit identifies the
  activation for the launcher and every caller that joins it. The opening
  transaction can also write a configuration, prompt and position, each
  with its own later commit. A view of an activation ends before a later
  activation or a new run under the same id.
- `run.config` records a launch and its model binding. A listing shows
  the label, model, input files, working directory, program name and a
  delegated task's short assignment. For a process it shows the command.
  A resume, fork or model switch reads the complete configuration at that
  commit, including the agent's own system text, tools and instruction.
- `run.stop` (folded: yes): A stop asked of the run, and why: `user`,
  `released` by the call that awaited it, or `cap`, the spend cap the run or a
  run above it was started with, reached
  (`shared/schemas/runRecords.ts#RunStopReasonSchema`,
  `agent/runtime/spendCap.ts#'cap'`).
- `run.end` records the outcome, any classified error and process exit,
  and the full output. The display and listing retain only a short
  preview of a child's reply alongside its status.
  `readRunEnd` reads the latest result. A handle reads the complete result
  of its own activation, including when a later activation has ended.
- `run.removed` (folded: no): The deletion marker: last row of its aggregate, final.
- `run.description` (folded: no): A title, by `model` or `user`.
- `plugin.fact` (folded: no): A plugin's own kind about its run; core never reads `value`.
- `followup.queued` (folded: no): Input not taken yet, whole: a message's
  text, or a child's delivery with its facts typed, rendered as its envelope
  where it becomes the run's message. A message from another run carries
  the sender’s `uid` at submission. The display reads that identifier on
  `run.start` from `event_sequence`. Only the same sender may receive a
  reply or be opened from the message. A name without an identifier can
  still appear as text.
- `followup.paused` records a user's Stop when the previous activation
  already ended or already has a stop reason. It preserves the unread
  messages. Until the next activation, only a user message committed
  after this pause can start the run automatically.
- `followup.suggested` (folded: no): The next steps the user can choose from,
  each a message to send, the recommended one first, and what the request that
  wrote them cost. A root run
  asks for them on its own prompt prefix once it waits for a person
  (`agent/runtime/run/followUpSuggestions.ts#followUpSuggestions`); an external
  CLI's own guess is written with its `run.end`. The view drops them once
  input is queued or the run goes on; an open transcript keeps the ones not
  sent (`TranscriptView.suggested`). They are no part of the conversation:
  the model reads them only in a later such request, beside what the user
  then sent, to judge what to offer. The one recommended is also read in such a
  request of the project's other tasks.
- `followup.consumed` (folded: no): A queued follow-up was taken: delivered as a
  turn's message, answered by a tool, or dropped unread (a wake note cancelled
  or ended by a stop). A wake stays cancellable until its message commits.
  That transaction delivers only selected items still pending. If none
  remain, the selection adds no message and starts no turn.
  A person's `/compact` and model switch are no rows: the
  loop that runs the run holds them in memory until it takes them
  (`agent/followUp/FollowUpReader.ts#followUpReader`). A switch of a run
  nobody runs is its `run.config`, and so is one the run ends before taking,
  committed with its `run.end`.
- `approval.policy` (folded: no): A change of the run's approval policy.
- `run.position` (folded: yes): Where the loop stands.

The transcript tier is display rows too
(`shared/schemas/traceEvent.ts#TraceRowFieldsSchema`):
`log`, `tool.start` (a call's card opens; a script's call names
the `script` card that issued it as its `stageId`, the script's stage),
`tool.end` (it closes, with the call's output and the files it edited),
`usage` (one priced turn; a run with a run history stores none), and
`context.state`. A display read also shows each `model.message` response
with reasoning or text as a `response` row, which no row stores
(`controllers/session/rowReader.ts#responseRow`): its reasoning and its text
fill the transcript rows their streams wrote live, and it names the limit
that ended the response early.

A run with a run history stores neither: a display read shows the row that
issues a call as its `tool.start`, with the card the call's tool states for
its input read off the process's tool table
(`controllers/session/databaseLayer.ts#shownOver`), and its `tool.result`
as its `tool.end` (section 4, W3 and W4). A run without one (an agent-CLI child) stores both
(`shared/session/agentTrace.ts#openToolCard`).

A stream (`stream.start`, `stream.chunk`, `stream.end`) is transient: a
model's thinking or answer as it arrives, or a running tool's output. It is
not an arm of the stored vocabulary and never a row
(`shared/session/agentEvent.ts#StoredAgentEvent`); what a run keeps of a model's
text is its response. An attempt that fails mid-stream leaves nothing of what
it streamed.

## 4. Write points

A run's history is written through its run cell, `RunCell.append`, which commits
one batch per call (`agent/runtime/makeRunHistory.ts#'RunCell.commit'`). The loop's
write points are normative:

- **W1**, `tools.offered` and the `context.blob` rows it names: commit before a
  billed request of the step leaves the process, and `model.message` `accepted`
  before an accepted operation is observed.
- **W2**, `model.message` `response`: commits before any tool call
  dispatches (`agent/runtime/ModelInvoker.ts#'ModelInvoker.consume'`;
  `agent/runtime/loop/runLoop.ts#dispatchPendingResponse`).
- **W3**, `tool.intent`: commits after PreToolUse hooks and the guard, before
  the body runs, once per call
  (`agent/runtime/loop/toolCall.ts#bodyStarts`;
  `agent/runtime/loop/toolGuard.ts#guardedToolCall`).
- **W4**, `tool.result`: commits before the delivery that lets the loop
  continue (`agent/runtime/loop/toolCall.ts#resultRow`,
  `agent/runtime/loop/toolUseDispatch.ts#'toolUse.deliver'`).
- **W5**, `run.position`: commits at every loop-boundary wait and every halt; a
  request's wait keeps the position in force and writes nothing
  (`agent/runtime/loop/runLoop.ts#positionRow`;
  `agent/storage/runLifecycle.ts#endIn`).
- **W6**, `model.message` `retired`: commits when an accepted operation will
  not be observed again
  (`agent/runtime/ModelInvoker.ts#'ModelInvoker.invoke'`,
  `agent/runtime/run/backgroundTurn.ts#observeBackground`).

**W1.** A step MUST commit what it offers, its system text and tool
declarations as blobs the run does not hold yet, before a request sends it
(`agent/runtime/run/requestContext.ts#contextBlobs`). Background work the
provider accepted MUST commit its `accepted` row, with the operation and the
`controls` it was submitted with, before it is observed
(`agent/runtime/run/backgroundTurn.ts#submitAndObserve`). A resume rebuilds the
turn it observes from these rows and prepares nothing again
(`agent/runtime/run/requestContext.ts#acceptedTurn`). A valid receipt
naming a queued or running job is enough to commit acceptance. Interim
output and token counts can change before retrieval. The binding validates
the terminal result when it arrives. A provider rejection can also carry
an ID, so an ID alone cannot establish acceptance.

Failed submissions leave no attempt rows. A resume observes an accepted
operation or sends the turn anew. A compaction summary or helper call records
no row
(`agent/runtime/run/modelCall.ts#'modelCall.attempt'`). A summary's
usage rides the `context.edit` that lands it. A summary can replace history
only on a normal stop with nonempty text, no refusal parts and no tool calls
(`agent/runtime/run/compaction.ts#'compaction.compact'`).

**W2.** A completed provider turn of a loop invocation (one invocation's answer;
a loop turn may hold none, or several as the loop calls the model again after
tool results) MUST commit once, as one `response` row with a fresh `responseId`,
which puts the loop at `response.ready` without a position of its own
(`shared/session/turnRowHandlers.ts#'response.ready'`).

The response carries one dispatch fact per local call
(`agent/runtime/run/tools.ts#dispatchFact`):
its lane and card id, the call's id and tool being its part's
(`agent/runtime/ModelInvoker.ts#'ModelInvoker.consume'`,
`shared/schemas/runHistoryEvent.ts#responseCalls`). The loop MUST dispatch
only the pending response its fold holds
(`agent/runtime/loop/runLoop.ts#dispatchPendingResponse`). W2 does not cover a
compaction summary, whose answer its caller lands as a `context.edit`, or a
helper call, which records no row (W1).

**W3.** A call's `tool.intent` MUST commit after its PreToolUse hooks and its
guard, and before its body (`agent/runtime/loop/toolCall.ts#bodyStarts`,
`agent/runtime/loop/toolGuard.ts#guardedToolCall`). The guard asks for the
call's approval (`agent/runtime/loop/toolGuard.ts#callApproval`). The
intent names the call (its origin and id) and nothing else: the call's tool,
input and card are the row that issued it, a `response` or a `script.call`,
which a display read shows as the card's `tool.start`
(`shared/schemas/runHistoryEvent.ts#ToolIntentPayloadSchema`,
`controllers/session/rowReader.ts#callCard`). A call whose intent is
already committed MUST NOT commit another, and the fold refuses one
(`shared/session/turnRowHandlers.ts#already`).

**W4.** A call's `tool.result` names the card it closes, and a display read
shows the row as that card's `tool.end`, with the call's output and the files
it edited (`shared/schemas/runHistoryEvent.ts#ToolResultPayloadSchema`,
`controllers/session/rowReader.ts#callCard`). A body interrupted or cut by a
crash commits no result; a resume settles it (section 9, "`tool.intent`, no
result"). Every result names its call's card but a script's host
function's, which has none: a call that ends before its body starts (its
guard or a hook denied it, or its tool is not in the run), one a recovered
response never started, one after the turn ended and a started call settled
as outcome unknown each close the card their issuing row opened
(`agent/runtime/loop/toolCall.ts#skipCall`, `#resultRow`). The
delivering `append` MUST
commit only once every call of the response has settled, as one tool group bound
to the response (`agent/runtime/loop/toolUseDispatch.ts#'toolUse.deliver'`). A
delivery its settlements do not match is a defect
(`agent/runtime/makeRunHistory.ts#mismatchedDelivery`).

**W5.** The positions are `turn.ready`, `turn.begin` and `waiting`
(`shared/schemas/runHistoryEvent.ts#PositionAtSchema`); none carries an
outcome (`shared/schemas/runHistoryEvent.ts#RunPositionPayloadSchema`). A
`waiting` that ends a turn on a failed model call names the failure, and when
the loop sends the turn again by itself, if it does
(`shared/schemas/runHistoryEvent.ts#FailedTurnSchema`). A run's end
is its `run.end` alone, committed in one transaction with any report
(`agent/storage/runLifecycle.ts#endIn`). A stop drops scheduled notes
and leaves ordinary unread messages in the queue. It commits a `run.stop` row
naming its reason first (`user`, `released` by the call that awaited
it, or `cap`), and for a run no fiber here drives, the `run.end`
in the same batch (`agent/storage/runLifecycle.ts#stopRun`). A process that
exits stops nothing: a session's close interrupts its runs' fibers and MUST
NOT write a stop or an end for a run nobody stopped, so the run is left as
its rows stand and reads as interrupted, resumable, at the next open, as
after a crash (`agent/runtime/runRegistry.ts#interruptAll`,
`agent/runtime/AgentRunLifecycle.ts#endVerdict`). Every child is a
run that ends: a native child runs one cycle and ends with its report; a
process child (a background command, an agent CLI's turn) is one turn of
its process, ended with its exit (`agent/runtime/processRun.ts`). A child's
end queues its report in the same transaction, under
`${runId}:${activation}`, on the input of each run it works for
(`agent/storage/runLifecycle.ts#replyDelivery`): the runs whose messages it
took as work since its last end; until its first end also its parent,
unless the parent's call awaits it; and after that its parent when no run
asked (`shared/session/runRowReads.ts#reportRecipients`).
A message belongs to the task that sent it. A later task with the same id
can receive a report only if the child has taken work queued since that
task started. After the first end, work from a deleted requester still counts
as a request. The report stays with the child and does not go to the parent
in place of the missing requester.

**W6.** An accepted operation MUST be retired by a `retired` row when a user
stop's cancel is confirmed or when observing it fails, so a resume submits the
turn anew instead of observing work that is gone
(`agent/runtime/run/backgroundTurn.ts#observeBackground`,
`agent/runtime/ModelInvoker.ts#'ModelInvoker.invoke'`). A `retired` row that
names another operation changes nothing
(`shared/session/turnRowHandlers.ts#retired`). Cancellation requires the
provider to report `cancelled` for the same operation. The cancellation
receipt needs only its identity and status.

## 5. The fold

### 5.1 `RunState`

`RunState` is what the loop continues from: the position, the run's facts, the
canonical message history, the accepted operation, the pending response, the
requests, and the offered tools and contents. It has no schema and is never
persisted (`shared/session/runState.ts#RunState`).

### 5.2 Grammar

`applyRunRows(state, rows)` folds rows in order
(`shared/session/runState.ts#applyRunRows`). It MUST refuse a row whose commit
is not above the last folded one (`shared/session/runState.ts#applyRow`). Each
folded kind has one handler in a table keyed by row type: the state it requires
(any state, an existing one, or an opened run) and its move
(`shared/session/runState.ts#RowHandler`, `#ROW_HANDLERS`). A handler that
requires an opened run refuses a row before the opening `run.position`
(`shared/session/runState.ts#applyRow`). A row of any other kind is refused: its reader selects the kinds the fold reads
(`shared/session/runState.ts#RUN_STATE_ROW_TYPES`, `#isRunStateRow`), so no
display row reaches it. A rejection is a typed `RunHistoryInconsistent` whose
`detail` says what broke; only a delivery its results do not match is marked
(`mismatchedDelivery`), the one case a writer reads
(`shared/session/runState.ts#RunHistoryInconsistent`). The fold never defaults a
row it cannot apply (`shared/session/runState.ts#applyRow`).

A run is opened by its first `run.position`. Run history rows without an opening
position MUST fail the load as `inconsistent`
(`agent/runtime/makeRunHistory.ts#'RunHistory.loaded'`).

### 5.3 Where the loop stands

The fold reads where the loop stands from its newest `run.position`, and inside
a turn from the two rows no position restates: a `response` puts it at
`response.ready`, and the `append` delivering that response's results at
`results.ready` (`shared/session/runState.ts#LoopAt`,
`shared/session/turnRowHandlers.ts#'results.ready'`). Between turns it stands
at `turn.ready` or `waiting`, and a run is waiting for input at `waiting`
(`agent/runtime/loop/runLoop.ts#waiting`).

There is no halted position: a `run.end` is the halt, and a resume continues
from where the loop stood (`shared/session/runState.ts#RunState`).

### 5.4 The commit path

`RunCell.append` MUST fold the batch onto the cell's state before it publishes,
and MUST refuse, with nothing committed, a batch the fold rejects
(`agent/runtime/makeRunHistory.ts#'RunCell.commit'`). It MUST check the assembled
message history against `PreparedHistorySchema` from where the batch changes it
(`agent/runtime/makeRunHistory.ts#unprepared`). It MUST refuse a durable model
origin carrying userinfo, a query string or a fragment
(`agent/runtime/makeRunHistory.ts#prepare`, the rule `@texra-ai/llm` owns). After the commit it folds the
committed rows, at the commits the store assigned, and that state is the one the
loop continues from (`shared/session/runState.ts#applyRunRows`). The
read-append-fold region is uninterruptible and serialized per cell
(`agent/runtime/makeRunHistory.ts#'RunHistory.open'`); rows another writer commits
to the run (a stop, a run's end, appended in the ending transaction with no
cell) are ordered by the publisher, and nothing continues from them until
the next open folds them (`agent/storage/runLifecycle.ts#endIn`).

A batch that carries a `context.edit` with a `response` MUST place the edit
immediately before the response, and an edit MUST be the first message-bearing
row of its batch (`agent/runtime/makeRunHistory.ts#contractViolation`). Every
edit of an opened run is written on the run's own fiber at a request boundary
(`agent/runtime/run/compaction.ts`): a tool call cannot write one, so the
agent's `context` tool records its request in its result and the boundary
applies it.

### 5.5 Resume is the same function

The loop holds no copy of the conversation. It reads every branch off the fold,
so the live path and the resume path are the same steps
(`agent/runtime/loop/runLoop.ts#loopBody`, `#runTurn`). A resume enters the
same program, `runToolUse`, opening with an activation instead of a
registration (`agent/runtime/loop/runLoop.ts#openToolUse`), through the same
run program as a fresh launch, `executeAgent`
(`agent/runtime/executeAgent.ts#executeAgent`), reached from `resumeRun`
(`controllers/session/resumeRun.ts#resumeRun`).

A resume MUST be refused when the rows hold no opened run
(`agent/runtime/loop/runLoop.ts#NOT_RESUMABLE_MESSAGE`). A fresh launch MUST
be refused when the run already exists
(`agent/storage/runLifecycle.ts#already exists; resume it`).

## 6. Retry

Every automatic resend MUST go through one loop
(`agent/runtime/resend.ts#resending`), which keeps a call's attempts and their
failures in memory, as Codex and opencode keep them. It sends again while llm
says the same request can succeed and the budget lasts. Two callers use it: a
turn's call, `ModelInvoker.invoke`
(`agent/runtime/ModelInvoker.ts#'ModelInvoker.invoke'`), and a call off the
rows (a compaction summary, a helper call), `callModel`
(`agent/runtime/run/modelCall.ts#callModel`), which has no row and no person.

| The turn holds                             | What `invoke` does                     |
| ------------------------------------------ | -------------------------------------- |
| no accepted operation                      | send the next attempt                  |
| an accepted operation                      | observe it; never resubmit             |
| a failure that may pass, within the budget | wait, then send the next attempt       |
| any other failure                          | end the turn failed, with that failure |

What a failed attempt means for its turn is decided once
(`agent/runtime/ModelInvoker.ts#failedAttempt`):

- A failed observation of an accepted operation always ends the turn. Both the
  first retrieval and one after a restart retire the matching invocation
  and attempt. Neither can trigger a resend or overflow compaction.
- For an immediate background reply, the binding applies the provider's
  retry policy to an explicit rejection. Invalid usage on a rejection
  produces a warning and no counts. It cannot change the retry decision.
  Cancellation and an unreadable completed result stop the submission.
- After a `continuation-gone` failure of an attempt that sent a continuation,
  the full transcript is sent at once. This happens once per turn and spends
  none of the budget.

The invoker reports any usage the provider returns, including on a failed
observation after restart. Each process times only its own stream
(`agent/runtime/ModelInvoker.ts#'ModelInvoker.consume'`). The invoker logs the
failure that ends a turn and passes it to the loop. Only an overflow before
acceptance can trigger compaction (`agent/runtime/loop/runLoop.ts#runTurn`).
An attempt that fails writes nothing. While the loop pauses before an automatic
retry, the session view names the call's failure, the attempt and its time
(`agent/runtime/runRegistry.ts#retrying`). The failure that ends the turn is on
the `waiting` it leaves. A resume, a retry or the person's next message starts
with a fresh retry budget. A request interrupted before acceptance was
recorded is sent again.

A failed turn is sent again in two ways, each a `turn.ready` after that
`waiting`:

- **A person asks** (`run.retry`,
  `controllers/session/SessionRequests.ts#'SessionRequests.retry'`). A run
  nobody runs here resumes first. For a retry and for a person's message after a
  failure the run binds its model again, so a new key, sign-in or plan setting
  takes effect (`agent/runtime/loop/modelSwitch.ts#rebindModel`).
- **The plan that ran out resets.** A root that waits for its person records when
  (`agent/runtime/run/resendAtReset.ts#failedTurn`), unless
  `model.retry.atReset` is off or nothing states the reset. It keeps the account
  it is bound to. When a later reading of that account shows the used-up windows
  at most half used, the turn is sent then (`model/planQuotas.ts`, `restored`);
  the wait MUST NOT poll for one. When the run is on another model or account by then, the loop
  MUST NOT send the turn by itself. An app that opens the project resumes the run
  to wait for a time still ahead; a time already past waits for the person.

Each call MUST count its own resends and share no state with any other
call, run or project, as Codex's does. Before each resend the loop pauses as
long as the provider asked (`retryAfterMs`), else a jittered backoff that
starts at 1,000 ms and doubles with each failure of the call, capped at five
minutes (`agent/runtime/resend.ts#resendDelayMs`).

An accepted operation a resume finds MUST be observed and MUST NOT be
resubmitted (`agent/runtime/ModelInvoker.ts#'ModelInvoker.observeAccepted'`).
Before activation, the binding must support background observation and
match the recorded model origin. A mismatch leaves the operation available
for the original binding. Until observation finishes, the loop uses the
recorded offer for dispatch and leaves input, model switches and prompt
updates for the next request (`agent/runtime/loop/runLoop.ts#openToolUse`,
`agent/runtime/loop/step.ts#dispatchTools`).

A subscription session's token is llm's to renew, inside the request: the
binding hands the transport the session's token
(`agent/runtime/modelAccess/credentials.ts#subscriptionCredential`), which llm
reads before each request and, when the provider rejects it, renews once and
sends the request again; the rejected request was not billed, and the loop never
sees it. A session that cannot give or renew a token fails the attempt as the
route's own failure, which says how to sign in again
(`common/errors/failureVerdict.ts#modelFailureOf`).

## 7. One process per project store

There is no daemon and no claim. A project store is held by the one process
that opened it, for its connection's life: the open of a file takes
`locking_mode = EXCLUSIVE` and the first write lock, and a second opener is
refused at once with `STORE_HELD_MESSAGE`, never waited for
(`controllers/session/databaseLayer.ts#STORE_HELD_MESSAGE`,
`platform/defaults/fileStore.ts#'PRAGMA locking_mode = EXCLUSIVE'`). A Durable
Object is the lock itself: the platform runs one instance of it, and it holds
one project. The
holder is the store's one writer and one reader; a cold listing of a held
project fails the same way (`controllers/session/projectRuns.ts`). The
global store is shared across processes and holds values alone, served by
its own layer with no event machinery
(`controllers/session/globalDatabaseLayer.ts#globalDatabaseLayer`); a change
another process makes to it is seen through a 250 ms poll of SQLite's
`data_version`
(`platform/defaults/fileStore.ts#data_version`), where the driver says another
process can write (`shared/session/storeDriver.ts#foreignWrites`).
A read of whether something changed (that poll, a values change feed) that
keeps failing is retried for about a minute and then reported as a change,
so its reader's own read meets the failure
(`controllers/session/currentValues.ts#changeRead`). A project store runs no poll: its holder learns what it committed from its own
publisher.

### 7.1 Aggregates

The first row of an aggregate MUST be `run.start`. It creates
the aggregate at sequence 1. Later appends increment the sequence only
while the aggregate is open. An append to a closed aggregate MUST fail
with `DatabaseAggregateClosed` and write nothing
(`controllers/session/databaseLayer.ts#START_SEQUENCE`, `#NEXT_SEQ`,
`#appendRows`). The session’s run registry records which
runs this process drives. The session publishes these
to the view as `runsHere` (`agent/runtime/runRegistry.ts#runsHere`,
`shared/schemas/sessionViewInput.ts#SessionViewInputSchema`). A run is
interrupted when it has no holder, has no end and is not waiting
between turns (`shared/session/sessionView.ts#isInterrupted`). The view
updates activity and spending independently, from children to parents
(`shared/session/sessionViewUpdate.ts#updateTotals`).

### 7.2 Resume

A tool submits its message to the session inbox. The session commits sends
in order for each run. After an opened run releases its id, the session
checks the run's pending input, its parent and each recipient of its report.
The check survives a failure during cleanup
(`agent/runtime/runRegistry.ts#giveUp`).

A host request and an automatic wake use the same opening
(`controllers/session/resumeRun.ts#openResume`). The registry holds the id
before the fiber reads the stored configuration. A missing record or
closed input prevents activation. An automatic wake waits for any competing
opening or stop to finish. A successful opening reads its own input. If
the claim was rejected and no reader opened, the session checks again.
A failed launch leaves the input queued
(`controllers/session/resumeRun.ts#resumeForInput`).

The next fresh model request includes readable input even when the last
message was an unanswered instruction. A message held until the turn ends
waits for that boundary. An already accepted background operation keeps
its original input (`agent/runtime/loop/runLoop.ts#runToolUse`).

The caller awaiting a child holds a claim on that fiber
(`agent/runtime/runRegistry.ts#register`). Interrupting the caller can
release that fiber only. A later activation under the same id continues.

A concurrent host request waits for the opening and joins the same
activation. If the end has already committed, the resume waits for the
fiber to exit and tries again (`controllers/session/resumeRun.ts#resumeRun`).
A fresh launch under the same id is refused
(`agent/runtime/runRegistry.ts#RunLive`).
A stop during opening writes its row, interrupts the fiber and refuses
the resume (`agent/runtime/runRegistry.ts#RunStopped`). Unfinished rows,
including any the opening committed while the stop was in progress, end
cancelled with the stop's reason (`agent/runtime/runRegistry.ts#endUnopened`).
A second user Stop during cleanup also covers messages accepted since
the first Stop. The original reason for ending the activation remains
unchanged. An explicit resume can still read all pending messages.

A child resumes as itself,
whoever asks. A resumed run first ends each run below it (a child, or a
child's child) that a dead process left with no end and no fiber here
drives, deepest first, failed, with a notice that its outcome is unknown,
which its end delivers
(`agent/runtime/leftoverChildren.ts#endLeftoverChildren`). Other recipients
of these reports can resume immediately. Interrupted descendants retain
their messages for a later resume.

Opening a session starts no run. A host whose process can end at any time
asks the session to go on (`effect/sessionPrograms.ts#resumePending`): it
resumes the runs with something to do that nobody has to ask for
(`effect/pendingWork.ts#pendingWork`), then answers whether one works here
and the time the next goes on by itself. A host whose process stays up asks
it instead to keep waiting (`effect/sessionPrograms.ts#continueWaiting`):
each conversation that goes on by itself at a time still to come is resumed,
so its loop waits for that time here. Both read one rule of what a run has to
do with nobody asking (`shared/session/sessionView.ts#unattendedWork`), which
also says what keeps a process and what closing it would cut. A conversation
that waits for its next message is left as it is.

The activation is one transaction: it folds the stored rows and commits the
activation rows (`agent/runtime/makeRunHistory.ts#activate`). A request the
previous process left waiting went with it: nothing of it is stored, so
there is nothing to cancel, and the call that asked asks again only if it
runs again (section 8.3).

### 7.3 Rejections

A write to a closed aggregate gets a `RunHistoryRefused` from the
run's next append, with nothing written
(`agent/runtime/makeRunHistory.ts#notOwner`,
`shared/session/runHistory.ts#runWriteError`). A tool call that meets a storage
rejection fails the dispatch instead of settling
(`agent/runtime/loop/toolCall.ts#readCause`). A request on a
run a launch here holds that would need the run stopped first is refused as
`RunActive` (`agent/runtime/runRegistry.ts#remove`).
A deletion checks the start commit in the listing against the stored run.
The deletion marker names the entire tree it removed. A bulk deletion
visits the children separately only when the parent could not be removed.

## 8. Requests

### 8.1 Kinds

The request kinds are a closed set the harness declares
(`shared/schemas/request.ts#RequestPayloadSchema`), each with the answers it
takes besides the two declines, `reject` and `deny`
(`shared/schemas/request.ts#REQUEST_ANSWERS`):

| Kind           | Asks                                    | Answered with    |
| -------------- | --------------------------------------- | ---------------- |
| `toolEdit`     | approval of a file edit                 | `approve`        |
| `bash`         | approval of a shell command             | `approve`        |
| `toolCall`     | approval of a call of any other tool    | `approve`        |
| `pluginTrust`  | trust of a plugin, or enabling it again | `approve`        |
| `proposal`     | approval of a proposed agent run        | `approve`        |
| `userQuestion` | answers to questions                    | `submit`, `skip` |

Every request blocks the tool call that opened it, and one decision answers
it and lets that one waiting call go on.

### 8.2 Decisions

A decision is one of `approve`, `submit`, `skip`,
`reject` and `deny`
(`shared/schemas/request.ts#RequestDecisionSchema`).

### 8.3 Protocol

- Each request that waits for a person gets a fresh, opaque `requestId`
  (`agent/runtime/runGrants.ts#sessionApprovals`). Every window sees that
  same id for as long as the request waits. A window uses it with the
  `runId` to read the preview or send a decision. If the same call asks
  again, even about identical content, an answer to the earlier request
  cannot approve the new one.
- A request lives in the memory of the process whose run asks it, for as
  long as its asker waits (`agent/runtime/runGrants.ts#sessionApprovals`),
  as in Codex and opencode. It is listed in the session view's local
  snapshot beside the runs held there, which crosses to every window
  attached to the service (`shared/session/sessionEvents.ts#SessionEvents`,
  its `local`). A client lists and counts only the requests it can answer
  (`shared/session/sessionViewUpdate.ts#requestsForRun`). The outcome reaches
  the model as the asking call's result. A grant ("approve all in this task") stays durable as the
  run's `approval.policy` row.
- The approval policy answers a request as it opens when it can, and then
  nothing is listed (`agent/runtime/requests.ts#openRequest`). A grant turned
  on answers every waiting request it covers once its `approval.policy` row
  is durable, and a request listed after its asker read the policy is checked
  against the grants as it is listed
  (`agent/runtime/runGrants.ts#sessionApprovals`).
- The runtime sets `answeredBy` when the request opens
  (`agent/runtime/requests.ts#answererOf`). A user question, a request to
  trust native code and an explicit `ask` from a `PreToolUse` hook require
  a person. The shell grant answers a shell command and nothing else; a call
  of any other gated tool takes the delegated-work grant. The initial check and any change to the run's grants while
  the request waits use the same `answeredBy`.
- The first decision a waiting request is given wins. A later one, or one for
  a request that does not wait here (answered already, never asked, or of a
  run this process does not run), is rejected with the reason
  (`controllers/session/SessionRequests.ts#decideSurfaceRequest`,
  `#notWaiting`).
- An interrupted asker (its run stopped, its session closed, its process
  gone) leaves nothing behind: its request leaves the view with it. After a
  restart a call that was waiting asks again only if it runs again: one that
  waited before its body started (a command's approval) is reported to the
  model as not started, and the model calls it again; one that waited inside
  its body (an edit's review, a question, a plan) settles as outcome unknown
  (section 9).

## 9. Crash guarantees

The guarantees follow from the write points and the resume rules of sections
2 to 8. No suite cuts a run at each of its commits and checks all of them.
What is checked today, each on a scripted model:

- **a process killed in a script** (I4, I5): Another process resumes the run.
  The script and the call it left running settle as outcome unknown, and the
  child that had finished is not launched again
  (`packages/harness/example/08-crash-and-resume.ts#resumeProgram`).
- **a response's calls cut in the middle** (I2, I4): The finished call and the
  call left running are not run again, the latter settles as outcome unknown,
  and every call is delivered with one result
  (`packages/harness/test/agent/followUp/ToolUseDispatchInterruption.vitest.ts#'leaves no half-delivered tool turn in history, and resume pairs every call'`).
- **a store cut after the results that end a turn**: The resume asks the model
  nothing more
  (`#'a turn its delivered results ended stays ended across a crash before its end is recorded'`).
- **a message left queued**: It is answered once, also when its producer writes
  it again after the restart
  (`packages/harness/test/agent/followUp/ToolUseWait.vitest.ts#'delivers a follow-up its rows still queue exactly once, with the message it becomes (C3)'`).
- **a child's result sent again** (I6): Its parent is given it once
  (`packages/harness/test/agent/followUp/ToolUseFollowUp.vitest.ts#'admits a replayed child delivery at most once'`).

No suite is written for I1, I3, I7, I8 or I9. The guarantees:

- **I1**: Where the model answers a resent turn as it did before, recovery
  reaches the clean run's outcome: its answers, view edits, call results,
  children and fork.
  Where the cut fell inside a call's body, that call settles as outcome
  unknown and what follows is the model's choice, so those fields are not
  compared.
- **I2**: A call settled before the crash is not executed again, and no call
  settles twice.
- **I3**: One model invocation has at most one committed response.
- **I4**: A command subject to approval runs only after its approval, given
  in the process that runs it; no call whose body started and did not finish
  runs again by itself: it settles as outcome unknown, and only a new call
  the model or a person makes runs it, which asks again (section 8.3).
- **I5**: A child a crash left with no end is ended, with an unknown outcome,
  when its parent resumes; nothing launches it again for its call; no child is
  left without a terminal row.
- **I6**: A child's result is delivered to each run it works for at most
  once; a result a recipient cannot take stays in the child's run report
  with a warning (`agent/storage/runLifecycle.ts#replyDelivery`).
- **I7**: A fork keeps the history it was registered with; compaction keeps
  the context it committed.
- **I8**: A run's halt commits with its end; a run a person stopped never
  reads as interrupted. A run its process left, by a crash or by exiting, has
  neither stop nor end and reads as interrupted.
- **I9**: Turning off a run's shell bypass is acknowledged only after its row is
  durable.

Against a live model, a resent attempt (section 6) may answer differently;
what recovery preserves is every committed row; it reaches a terminal outcome
once the provider answers or a person decides each request the run opens. A
command a crash left waiting for its approval runs only once approved again
after the crash, and a crash inside one publisher job leaves neither half on
disk.

What survives at each commit point follows from sections 2 to 8:

- **what the step offers, no response**: The turn has no outcome: it is sent
  again with a fresh budget (section 6). A summary is not resumed: it starts a
  new invocation (section 6).
- `accepted`: The operation is observed under its recorded deadline, not
  resubmitted (`agent/runtime/ModelInvoker.ts#'ModelInvoker.observeAccepted'`);
  after `retired`, the turn is sent anew.
- `response`: The response is reused; no new invocation is made for it
  (`agent/runtime/loop/runLoop.ts#runTurn`).
- **a response's call, no intent**: The call is reported to the model as not
  started, whatever it was waiting on (a command's approval leaves nothing
  stored), and the model calls it again if it still needs it
  (`agent/runtime/loop/toolUseDispatch.ts#finishCall`).
- `tool.intent`, no result: The body may have run, even one that was waiting
  on a request: it settles as outcome unknown, whatever its tool, as Codex
  (aborted) and opencode (errored) settle it; a `script` call ends the calls
  it left without a result with it
  (`agent/runtime/loop/toolCall.ts#skipCall`, `#endScriptCalls`).
- `tool.result`: The settlement is reused; the call is not run again
  (`agent/runtime/loop/toolUseDispatch.ts#finishCall`).
- **delivery `append`**: The loop continues to the next step from
  `results.ready` (`shared/session/turnRowHandlers.ts#'results.ready'`).
- `run.end`: The lifecycle is over. A program's run stays finished, and a
  resume answers `finished`
  (`agent/storage/continuation.ts#continuationOf`); a loop-driven
  conversation continues on a resume in a new lifecycle
  (`shared/session/runActions.ts#continuesFromRows`), from where its
  rows left the loop (`shared/session/runState.ts#LoopAt`).

These are guarantees about committed state. An external effect that finished
before its result committed stays uncertain; I4 governs it. A process killed after its
command's effect and before its result reports the command as outcome unknown
and never reruns it automatically; the model may still issue a new command,
which runs under I4.

## 10. Conformance

These existing suites check the sections above. Each citation names a test by
its title.

- **2.1 file and schema**:
  `src/test-kernel/controllers/session/sessionEvents.vitest.ts#'moves a truncated store aside and opens a fresh one'`,
  `#'refuses a store of a newer schema and changes nothing'`;
  every driver: `packages/harness/src/testing.ts#checkStoreDriver`, run on
  Node, on Bun and in a Durable Object by
  `packages/harness/scripts/example-packed.mjs`;
  a run whose Durable Object ends mid-run, resumed by the next instance:
  `packages/harness/example/_workerd.mjs`
- **2.2 envelope**:
  `src/test-kernel/controllers/session/sessionEvents.vitest.ts#'assigns a dense seq per aggregate and one commit order across them'`,
  `#'reopens at the committed ordinal and never reuses one'`,
  `#'stores a large string once, compressed, and reads it exact'`
- **2.3 publisher**:
  `src/test-kernel/controllers/session/sessionEvents.vitest.ts#'shows complete history before the live updates'`
- **2.4 versions**:
  `src/test-kernel/controllers/session/sessionEvents.vitest.ts#'skips a row that does not decode, and the run still reads and lists from the rest'`;
  `packages/harness/test/controllers/session/rowCodec.vitest.ts#"reads a fact at its kind's version and skips any other"`
- **5 fold**:
  `packages/harness/test/shared/session/runHistory.vitest.ts#'holds the batch contract: a mismatched delivery dies, a loose-keyed attachment is accepted'`
- **6 retry**:
  `packages/harness/test/agent/runtime/RetryState.vitest.ts#'stops automatic attempts at the configured limit'`
- **7 one process per store**:
  `src/test-kernel/controllers/session/sessionEvents.vitest.ts#'closes a run tree with its dependents and collects it'`,
  `#'refuses a store another OS process holds'`

## 11. Non-goals

- **No daemon.** The CLI or SDK process is the unattended runner; a project
  store is held by one process at a time (section 7), and several processes
  work on several projects
  (`.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md`,
  "Runs and history").
- **No untrusted third-party code in process.** Third-party plugins are data,
  MCP servers and out-of-process hooks
  (`.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md`,
  "Plugins and tools"). The one exception is an installed plugin's native entry,
  `harness.mjs`, which a person trusts at its digest before it is imported, and
  whose tools run under the gate and deadline an MCP server's tool has
  (`common/plugins/nativeEntry.ts#NATIVE_ENTRY_FILE`,
  `tools/nativePlugins.ts#hostRun`).
- **No second SQL dialect, and no asynchronous store.** A driver chooses where
  the one SQLite database is kept (section 2.1). Postgres, or SQLite reached over
  a network or through a worker, would need its own statements or a publisher
  that awaits a commit
  (`.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md`,
  "Runs and history").
- **Closed request kinds.** The request kinds of section 8.1 are fixed;
  typed-RPC code plugins and an open schema registry wait for a named plugin
  that cannot be MCP plus hooks plus data
  (`.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md`,
  "Typed-RPC deferral (D11)").
- **No exactly-once external effects.** The protocol promises one settlement per
  call, not one execution of an arbitrary external effect (section 9).
- **No once-only billing.** A resume sends again a turn whose outcome no
  row recorded (`agent/runtime/ModelInvoker.ts#'ModelInvoker.invoke'`); the
  earlier attempt may have been billed. I3 bounds the committed responses of
  an invocation, not its billings.

## 12. Open questions

1. `packages/harness/AGENTS.md` says `tool.intent` commits after a call's hooks,
   guard and approval. The guard asks only for tools with a declared
   `command` or `requiresApproval: true`, or when a `PreToolUse` hook asks; a tool
   whose body opens its own request, such as a file edit's review
   (`builtins/approval/toolEditApproval.ts#requestToolEditApproval`), asks after
   its intent committed (`agent/runtime/loop/toolGuard.ts#guardedToolCall`),
   so after a restart such a call settles as outcome unknown (section 9): the
   stated order is not universal.
2. The tests are the contract. This document
   restates the tests and the code; where it and they disagree, they win.
