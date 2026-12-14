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

Measured on the validation model's crash conversation (five direct calls,
then a script that reads, runs a command and awaits a child, then a script
of two `context` calls): the run's rows went from 108 rows and 89,540 bytes
to 106 and 86,415; without the tool schemas and request context, from
24,157 to 21,020 bytes. The first script's own rows went from 12 rows and
5,092 bytes to 11 and 3,502. A script call that runs one command now
stores the script code once (the response), the command once (its
`script.call`) and the output twice (the command's `tool.result` and the
append), as Codex keeps two of each.

- **A call has one attempt.** `attempt` is gone from `tool.intent`,
  `tool.result`, the run state's call status, `RunCall`, the `tool.start`
  display row, the transcript and the `tool_calls` history table.
- **`tool.intent` names the call alone** (its origin and id). A card opens
  at the row that issues its call: a display read shows each call of a
  `response`, a script run's `handed-down` call and a `script.call` (which
  now carries the stage id) as its `tool.start`, with the card its tool
  states read off the process's tool table (`statedCardOf`,
  `controllers/session/databaseLayer.ts`), one display row from one stored
  row, live and cold. The denied call's stored `tool.start` is gone with it.
  A response's cards open with the response, not one by one as each body
  starts.
- **A model's `script` call stores no `tool.result`.** Its result waits in
  memory until the delivering `append`, which names the card it closes
  (`closes`); a display read shows that as the card's `tool.end` with the
  text the model was given, and the history query ends the call from it.
  A process that exits after the script finished and before the delivery
  leaves it as outcome unknown. A script run's handed-down call keeps its
  `tool.result`: it is the run's result, and no model reads its append.
- An earlier build's rows read: its intent as the marker it is, its
  `script.call` without a stage id (its calls' cards show outside the
  script's stage), its script results as `tool.result` rows.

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
- **A script run's handed-down call** stores its result twice: its
  `tool.result`, which the run ends with (its value, a background script's
  delivery), and the delivering `append`, which no model reads. Dropping the
  append means its `tool.result` closes the pending response itself.
- **A `tool.result`'s `logId`** restates its call's card id, which a display
  of the result row alone cannot read from the row that issued the call.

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
  keeps `logId` (see "Open").
- **`context.state`** holds the context window the bound model had, which no
  row records, and is listed for the cold gauge.
- **A user message's `log` row** carries the attachment kinds its media
  converted to, which only the conversion knew.
- **A denied call's stored `tool.start`** carries the card its tool stated
  for the input (`ToolDefinition.card`), read from the step's registry.
  Reversed in the rest of step 4: the display read states the card from the
  process's tool table, so a card opens from the issuing row.
- **`run.removed.runIds`** is read where the marker is published
  (`sessionOwners.ts`), which runs no query.
