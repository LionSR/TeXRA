# Mechanisms Codex and opencode do not have, left open on 2026-12-14

Date: 2026-12-14
Status: proposed
Origin: a find-simplification run measured against the owner's rule of
2026-12-14, "no design more complex than opencode/Codex", and "we cannot
maintain something that is excessively complicated". Four read-only surveys
covered stored row kinds and tables, model access and retries, the run
lifecycle and resume, and the published API surface. The plan this
continues is the "Session storage compared" note: step 1 is #15527, and
step 2 is #15534.

## Landed in this run

- The process-wide retry gate (`ModelRetryGate`: route cooling, recovery
  probes, route keys over a hashed bearer) is gone. Each model call waits
  out the provider's `retryAfterMs`, else a jittered backoff from one second
  doubled per failure of that call (`agent/runtime/resend.ts`), as Codex
  does. llm's failure `scope`, which only the gate read, and the dead
  `partialText` field go with it.
- The declined-routes plumbing, which nothing writes once the retry request
  is gone, and the bind's config override, whose one passer was the retry's
  rebind, are deleted. A run's binding records its backend only.
- A follow-up's text is no longer stored a fourth time (the append's
  `input.instruction` and its blob, read only by a fork that copied it).

## Landed after the owner's ruling (2026-12-14)

The owner ruled to delete the six mechanisms below: after a crash or a
restart, a started call settles as outcome unknown, as in Codex (aborted)
and opencode (errored), and the person or the model continues it. Items 1
and 5 landed together.

- **Owned-child reattachment and leftover-children resume** (items 1 and
  5). Child run ids are minted like any run's; `earlierChild`,
  `recoverAgentChild`, `standingOf`, `resumeOwnedChild`,
  `resumeSubagentInBand`, `owningCall`, `openCallChildren`, the derived ids
  and the `ownedBy` redirect (`resumeOwner`) are gone. A resumed parent
  ends each run below it a dead process left with no end, deepest first,
  with the "outcome is unknown" notice (`endLeftoverChildren`,
  `agent/runtime/leftoverChildren.ts`).
- **Script replay from the top** (item 2). Reverses the 2026-10-01
  direction that journal replay is our edge. `ScriptDiverged`, the
  commit-order hand-back, the sandbox's delivery handshake and
  `determinism.js` are gone; a cut-short script and the calls it left
  without a result settle as outcome unknown (`endScriptCalls`,
  `agent/runtime/loop/toolUseDispatch.ts`). A stopped background script no
  longer offers Resume.
- **Read-only re-runs** (item 3). The `replay` declaration is gone from
  every tool, the dispatch facts and `script.call` rows; `resumedAttempt`
  answers null for a started body past its requests.
- **Overdue wakes at open** (item 4), the full cut: `wakePendingNotes`
  and the session and registry wake timers. `wake` refuses a run that ends
  after its cycle.
- **Hook outcome records and pins** (item 6). The `hook.outcome` kind and
  `tools.offered.hooks` are gone; what a hook said is kept in memory for
  its point.

Left by these cuts, each a format change for a later step:

- A call's `attempt` (on `tool.intent`, `tool.result` and request ids) is
  now always 1: a resume reruns a started call only at the attempt it
  started (one waiting on a request).
- `tools.offered.modules` only feeds a resumed step held to its record;
  with no script replay that step could offer the current modules.

## Landed after this run: the rest of step 2

- **Stream markers and `response.finalized`.** A run stores no
  `stream.start`, `stream.end` or `response.finalized` row: the display
  read shows each committed `model.message` response as a `response` row
  (`controllers/session/rowReader.ts#responseRow`), whose reasoning and
  text fill the transcript rows their streams wrote live
  (`responseStreamId`). The start, chunk and end are live only, carried on
  the session's transient text. An attempt cut off mid-stream leaves
  nothing stored, as in Codex.
- **Debug log rows.** A diagnostic is `Effect.logDebug`, which the process
  log takes, never a session row: `AgentTrace` has no `debug`, a `log` row's
  level is never `debug`, and the verbose transcript setting that showed
  debug rows is gone.

## Landed after this run: step 3

- **Approval requests in memory.** A pending request lives in the session's
  approvals (`SessionApprovals.ask`, `agent/runtime/runGrants.ts`), listed
  in the session view's local snapshot beside the runs held there, and is
  never written: the `request.opened` and `request.decided` kinds, the
  registry's held answers, the resume-to-answer path, the activation's and
  the end's cancellations, the run state's requests and the trace export's
  decision redaction are gone. A grant stays the `approval.policy` row. A
  call that was waiting when its process exited is reported to the model as
  not started (before its body) or settles as outcome unknown (inside it),
  and the model calls it again; an answer for a request nothing waits on is
  rejected.

## Landed after this run: step 4

- **`process.exit` folded into `run.end`.** A process run's exit is the
  `exit` of its `run.end` row, which `readRunEnd` reads; the `process.exit`
  kind and the record's `exit` are gone. `run.end` keeps version 1: an
  earlier build's end, which has no exit, reads right, and its `process.exit`
  row is skipped. The listing projection rebuilds at v6.
- **Dispatch facts name no call.** A `response` row stamps each local call's
  lane and card id only; its id and tool are its call part's, paired on read
  (`responseCalls`, `shared/schemas/runHistoryEvent.ts`). A `handed-down`
  call keeps both. `model.message` keeps version 3: an earlier build's facts,
  which restate the call, read right.

## Landed after this run: the rest of step 4

- **A call has one attempt.** `attempt` is gone from `tool.intent`,
  `tool.result`, the run state's call status, `RunCall`, the `tool.start`
  display row, the transcript and the `tool_calls` history table.
- **`tool.intent` names the call alone** (its origin and id), so a script
  call's code and its command are each stored once: in the response and in
  the command's `script.call`. A card opens at the row that issues its
  call: a display read shows each call of a `response`, a script run's
  `handed-down` call and a `script.call` (which now carries the stage id) as
  its `tool.start`, with the card its tool states read off the process's
  tool table (`statedCardOf`, `controllers/session/databaseLayer.ts`), one
  display row from one stored row, live and cold. The denied call's stored
  `tool.start` is gone with it. A response's cards open with the response,
  not one by one as each body starts. An earlier build's intent reads as the
  marker it is; its `script.call` has no stage id, so its calls' cards show
  after the script's card instead of under it.

## Landed after this run: the storage leftovers (2026-12-15)

- **`followup.closed` is gone.** Its one writer was a resume of a run with
  no agent configuration (`Inbox.closeInput`), and what it closed is
  already decided from the rows: a message to a stored run is refused when
  `continuationOf` (`agent/storage/continuation.ts`) finds nothing to
  continue from, which now includes a run whose rows hold no
  configuration, and a deleted run's input is closed by its `run.removed`.
  A resume that finds no configuration refuses and writes nothing. This
  reopens `ROW-followup-closed-as-run-removed` on its own condition (the
  send path refuses a run that has no records), so the entry is deleted.
  An earlier build's `followup.closed` row is skipped on read.
- **`/compact` and `/model` are held in memory.** A request of a run whose
  loop runs here is held by the run's reader (`FollowUpReader.switchModel`,
  `compact`) until the loop takes it, as Codex holds an override: a switch
  at the next model call, or at once while the loop waits for input, and a
  `/compact` at the next request, waking a waiting loop. What persists is
  each one's effect, the `run.config` and the `context.edit`. A process that
  exits first drops the request. A switch of a run nobody runs here writes
  its `run.config` through the run's cell, under the registry's inactive
  hold, and the next resume binds it. The `control` follow-up content, the
  `applied` disposition, the consumed rows a switch, a `/compact` and a
  run's end wrote for requests, `RunView.queuedModel` and the commit-order
  rule between a `/compact` and a message are gone. An earlier build's
  control rows are skipped on read.

## Landed after this run: the executions routes

- **Six file-browser routes of `executions` are gone**, which neither
  Codex nor opencode has: `/executions/{id}/config` (the start config the
  model launched with; `texra history show` keeps its view through
  `serializeFilteredConfig`), `/report` (the summary prints it under
  "Result:"), `/files` and `/files/{path}` (the run's storage directory
  holds debug dumps when `debug.saveModelIO` is on and the person's
  transcript exports) and `/workspace-files` and `/workspace-files/{path}`
  (the live file at the run's root, as `read_file` reads it). A run's
  summary lists the files its calls edited by absolute path ("Edited
  files:"), for `read_file`. `assertNoParentTraversal` and
  `formatFileView`'s `maxLines` go with them.

## Open: next steps of the storage plan

- **`run.report` is not derivable as planned.** The text is not rebuilt from
  `run.end`, `run.config` and the activation for any run kind: every
  delivery carries `wallTimeMs`, read off the clock against the in-memory
  `startedAt` and stored nowhere else; a process child's delivery carries
  what only its turn returned (an agent CLI's response, thread id and cost
  lines; a command's output tail and exit); a background script's carries
  the summary built at its end. Only where the end queues the delivery on a
  recipient's input is the report a copy, and an awaited child or a root has
  none. Deriving it needs the delivery stored on `run.end` instead, which
  moves the copy rather than deleting it.
- **`run.start.identity` for a native run** restates `run.config`
  (`identityOf`: the agent's label, or the background script's title). A
  process run's identity (`process` versus an agent CLI, and its tool) is in
  no other row, so deleting it needs that kind on the run's record first.
- **`handed-down`'s `argumentsText`** restates `AgentConfig.script` (its
  code, title and timeout). The run state applies history rows only, so
  deriving it means the fold reads the run's record.
- **The `run.removed` marker and its collector** (a decision for the
  owner). opencode deletes a session's records directly; here a deletion
  commits `run.removed`, which closes the run and its open descendants
  (`event_sequence.closed_by`), and a collector removes their run
  directories and then the closed aggregates (`deletionCleanup.ts`, the
  store's `deletions`). Under one process per store, one transaction that
  deletes the run's aggregate and its descendants' (the foreign keys
  cascade to their rows, links, blobs and projections) covers the rows and
  a crash mid-delete. What the marker does that such a transaction does not:
  - A writer after the deletion (a send, a rename, a stop, a plugin fact)
    is refused as `DatabaseAggregateClosed` by `closed_by`. With the
    aggregate gone, `NEXT_SEQ` would create it anew at seq 1, which the
    seq-1 rule turns into a defect, so the append must refuse an absent
    aggregate for every row but `run.start` (a create statement and a bump
    statement in place of the one upsert).
  - The committed marker is the row that removes the run from every view:
    the session's (`sessionViewUpdate.ts#removeRun`), each reader's
    existence check (`sessionInputsLayer.ts`), the background service's
    windows and the history query, which follow the view. A delete commits
    no row, so the publisher's batch needs a list of removed runs beside
    its rows, and a paged cold read (`readDisplay`) that keeps markers
    across its pages today needs an existence check at its end instead.
  - The run directories under `runs/<id>` are files: removed after the
    commit, a crash between leaves them with nothing to collect them (the
    marker's pending pass retries today); removed before it, a failed
    delete leaves a listed run without its files. opencode accepts the
    first.
  - Dropping the `closed_by` column bumps the project store's stamp, and
    every existing project store, the owner's included, then fails to open
    until moved away; keeping it leaves a dead column.
    Measured on main at 16b939b: the collector and its queue, the pending
    pass, the closing and collecting statements, the marker's run list and
    the paged read's marker retention are about 150 lines, of which about 60
    come back as the absent-aggregate refusal, the batch's removed list with
    its readers, the cold read's check and the delete itself. It is a net
    deletion only with the stamp bump or a dead column, and with orphaned
    directories after a crash accepted; both are the owner's call.

## Checked and refused in this run

- **Request-context blobs for foreground requests only.** The blobs are
  stored once per digest, so the saving is about one small blob per request,
  and they feed the test-time check that rebuilds every sent request from the
  rows (`recordedRequest.ts#checkRecordedRequest`).
- **The durable follow-up queue.** Its rows are the message record, as
  opencode stores a prompt before the loop takes it; an in-memory queue would
  still need the feed and the controls.
- **`run_usage`, `listing_entry`, `current_value`, `event_blob`.** Each has
  a peer equivalent (Codex's token totals, opencode's session summary and
  key-value state) or stores less than inline copies would.

## Checked and refused in step 4

- **`tool.intent`'s and `tool.result`'s card fields** (`logId`, `toolName`,
  `section`) restate the dispatch fact or `script.call` so a display read
  shows a card from its call row alone (`callCard`), live and cold. Reversed
  for the intent in the rest of step 4: the row that issues a call shows its
  card's opening by itself, so the intent needs none of them; the result
  keeps `logId` (see "Checked and kept in the storage leftovers").
- **`context.state`** holds the context window the bound model had, which no
  row records, and is listed for the cold gauge.
- **A user message's `log` row** carries the attachment kinds its media
  converted to, which only the conversion knew.
- **A denied call's stored `tool.start`** carries the card its tool stated
  for the input (`ToolDefinition.card`), read from the step's registry.
  Reversed in the rest of step 4: the display read states the card from the
  process's tool table, so the issuing row opens the card.
- **A model's `script` call's own `tool.result`** restates the output the
  delivering `append` gives the model, the one copy of a script call's
  output beyond Codex's two. Dropping it (#15548, reverted there) meant
  holding the result in memory until the delivery, closing the script's
  card from the append (`closes`) and rebuilding the result, its returned
  value too, from the delivered text: a second representation of a call's
  result and a special path for one tool, for about 1 KB per script call.
  The row stays.
- **`run.removed.runIds`** is read where the marker is published
  (`sessionOwners.ts`), which runs no query.

## Checked and kept in the storage leftovers (2026-12-15)

- **A `tool.result`'s `logId`** names the card the result closes. The card
  id is minted with the response (`dispatchFact`, `run/tools.ts`) or with a
  script's call (`toolUseDispatch.ts`), because a provider may reuse a call
  id, so the result row alone can find the card only by reading the row
  that issued the call. The one way around that read is to derive every
  card id from `responseId` and `callId`: a rule that every opener and
  closer applies, that changes the card ids SDK consumers correlate on, a
  script stage's `stageId` and a child's `parent.call.card`, and that
  cannot say a host function's call has no card, which the null `logId`
  says today. That trades one stored id (about 45 bytes per call) for a
  second, computed representation of a card's identity. The field stays.
