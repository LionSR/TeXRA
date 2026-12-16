# Mechanisms Codex and opencode do not have: open items

Date: 2026-12-14
Status: proposed
Origin: a find-simplification run of 2026-12-14 and its follow-up steps to
2026-12-15, measured against the owner's rule of that day: no design more
complex than opencode's or Codex's. Four read-only surveys covered the
stored row kinds and tables, model access and retries, the run lifecycle and
resume, and the published API surface. The retry gate, child reattachment,
script replay, read-only re-runs, overdue wakes, hook outcome rows, stream
markers, stored approval requests, `process.exit`, a call's `attempt` and
`followup.closed` were deleted in those steps. This note keeps what is left
of the storage plan; the steps' text is in git history.

## Open

1. **`tools.offered.modules` only feeds a resumed step held to its
   record.** With no script replay, that step could offer the current
   modules, and the field
   (`packages/harness/src/shared/schemas/offeredTools.ts`) could go. A
   format change (`tools.offered` takes a row version).
2. **A `handed-down` call's `argumentsText` restates
   `AgentConfig.script`** (its code, title and timeout;
   `packages/harness/src/agent/runtime/loop/rows.ts`). The run state applies
   history rows only, so deriving it means the reducer reads the run's
   record.
3. **`run.start.identity` restates `run.config` for a native run**
   (`identityOf` in `packages/harness/src/agent/runtime/executeAgent.ts`:
   the agent's label, or the background script's title). A process run's
   identity (`process` or an agent CLI, and its tool) is in no other row, so
   deleting the field needs that kind on the run's record first.
4. **`run.report` cannot be derived as planned.** Its text is not rebuilt
   from `run.end`, `run.config` and the activation for any run kind: every
   delivery carries `wallTimeMs`, read off the clock against the in-memory
   start time and stored nowhere else; a process child's delivery carries
   what only its turn returned (an agent CLI's response, thread id and cost
   lines; a command's output tail and exit); a background script's carries
   the summary built at its end. Only where the end queues the delivery on a
   recipient's input is the report a copy, and an awaited child or a root
   has none. Deriving it needs the delivery stored on `run.end` instead,
   which moves the copy and deletes nothing. Decision: leave the row, or
   move the delivery.
5. **The `run.removed` marker and its collector** (a decision for the
   owner). opencode deletes a session's records directly; here a deletion
   commits `run.removed`, which closes the run and its open descendants
   (`event_sequence.closed_by`), and a collector removes their run
   directories and then the closed aggregates
   (`packages/harness/src/controllers/session/deletionCleanup.ts`, the
   store's `deletions`). Under one process per store, one transaction that
   deletes the run's aggregate and its descendants' (the foreign keys
   cascade to their rows, links, blobs and projections) covers the rows and
   a crash in the middle of a delete. What the marker does that such a
   transaction does not:
   - A writer after the deletion (a send, a rename, a stop, a plugin fact)
     is rejected as `DatabaseAggregateClosed` by `closed_by`. With the
     aggregate gone, `NEXT_SEQ`
     (`packages/harness/src/controllers/session/databaseLayer.ts`) would
     create it again at seq 1, which the seq-1 rule turns into a defect, so
     the append must reject an absent aggregate for every row but
     `run.start` (a create statement and a bump statement in place of the
     one upsert).
   - The committed marker is the row that removes the run from every view:
     the session's (`removeRun`,
     `packages/harness/src/shared/session/sessionViewUpdate.ts`), each
     reader's existence check
     (`packages/harness/src/controllers/session/sessionInputsLayer.ts`), the
     background service's windows and the history query, which follow the
     view. A delete commits no row, so the publisher's batch needs a list
     of removed runs beside its rows, and a paged cold read (`readDisplay`)
     that keeps markers across its pages today needs an existence check at
     its end instead.
   - The run directories under `runs/<id>` are files. Removed after the
     commit, a crash between leaves them with nothing to collect them (the
     marker's pending pass retries today); removed before it, a failed
     delete leaves a listed run without its files. opencode accepts the
     first.
   - Dropping the `closed_by` column bumps the project store's stamp, and
     every existing project store then fails to open until moved away;
     keeping it leaves a dead column.

   Measured on `main` on 2026-12-15: the collector and its queue, the
   pending pass, the closing and collecting statements, the marker's run
   list and the paged read's marker retention are about 150 lines, of which
   about 60 come back as the absent-aggregate rejection, the batch's removed
   list with its readers, the cold read's check and the delete itself. It is
   a net deletion only with the stamp bump or a dead column, and with
   orphaned directories after a crash accepted; both are the owner's call.

## Checked and left

- **Request-context blobs for foreground requests only.** The blobs are
  stored once per digest, so the saving is about one small blob per request,
  and they feed the check that rebuilds every sent request from the rows
  (`checkRecordedRequest`,
  `packages/harness/src/agent/runtime/run/recordedRequest.ts`).
- **The durable follow-up queue.** Its rows are the message record, as
  opencode stores a prompt before the loop takes it; a queue in memory would
  still need the feed and the controls.
- **`run_usage`, `listing_entry`, `current_value`, `event_blob`.** Each has
  a peer equivalent (Codex's token totals, opencode's session summary and
  key-value state) or stores less than inline copies would.
- **`context.state`** holds the context window the bound model had, which no
  other row records, and is listed for the cold gauge.
- **A user message's `log` row** carries the attachment kinds its media
  converted to, which only the conversion knew.
- **A model's `script` call's own `tool.result`** restates the output the
  delivering append gives the model. Dropping it (#15548, reverted there)
  meant holding the result in memory until the delivery, closing the
  script's card from the append and rebuilding the result from the
  delivered text: a second representation of a call's result and a special
  path for one tool, for about 1 KB per script call.
- **`run.removed.runIds`** is read where the marker is published
  (`packages/harness/src/controllers/session/sessionOwners.ts`), which runs
  no query.
- **A `tool.result`'s `logId`** names the card the result closes. The card
  id is minted with the response (`dispatchFact`,
  `packages/harness/src/agent/runtime/run/tools.ts`) or with a script's
  call, because a provider may reuse a call id, so the result row alone can
  find the card only by reading the row that issued the call. The way
  around that read is to derive every card id from the response id and the
  call id: a rule every opener and closer applies, that changes the card
  ids SDK consumers correlate on, a script stage's id and a child's parent
  card, and that cannot say a host function's call has no card, which the
  null `logId` says today. That trades one stored id (about 45 bytes per
  call) for a second, computed representation. The field stays.
