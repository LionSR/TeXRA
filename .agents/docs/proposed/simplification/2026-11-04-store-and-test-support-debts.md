# The session store and its test support: open items

Date: 2026-11-04
Status: proposed
Origin: a survey of the session store, its test support and one day's merges,
written on 2026-11-04 after the session-store review and checked again
against the tree on 2026-12-16. Most of its rows landed or lost their code
(the golden-store and crash-conformance suites are gone). This note keeps
what is still open; the survey's full text is in git history.

## Open

1. **A suite composes the session's runtime graph by hand.**
   `sessionGraphLayer` in
   `packages/harness/src/controllers/session/sessionLayer.ts` is private, so
   `src/test-kernel/controllers/session/sessionEvents.vitest.ts` writes the
   same composition again (the view service over `sessionInputsLayer`, the
   events layer over a store, `LocalRuntimeSource`, `TextChunkSource`,
   `TranscriptSubscriptions`, `SessionWorkspace`) to seed the store first. A
   layer added to the production graph has to be added there too. Fix: export
   the graph over a given `Database` layer, or one helper in
   `src/test-kernel/support/`.
2. **`storedRows` hands suites the stored JSON undecoded.** `storedRows` in
   `src/test-kernel/support/storeFaults.ts` returns each row's `data` as the
   raw string and reads a run's parent with `json_extract`;
   `src/test-kernel/cli/TuiApprovalRetry.vitest.ts` parses the string with
   `JSON.parse`. A field rename that real reads follow through the row codec
   breaks these readers. Fix: `storedRows` returns decoded events.
3. **`crashAt` names the projection tables.** `crashAt` in
   `src/test-kernel/support/storeFaults.ts` deletes `listing_entry` and
   `run_usage` beside `projection_state`, a second list of the tables
   `packages/harness/src/controllers/session/storeSchema.ts` declares.
   Clearing `projection_state` alone may be enough, since the projections
   rebuild on open; that is unverified. Verify, then delete the table list.
4. **`LabelsRootRuns` is a boolean reference with one writer and one
   reader.** It is a `Context.Reference<boolean>` in
   `packages/harness/src/agent/runtime/sessionDescription.ts`, set `true`
   only in `packages/harness/src/effect/processLayer.ts` and read only in
   `packages/harness/src/agent/runtime/executeAgent.ts`. The answer follows
   from which composition root built the runtime. Decision for the owner:
   decide it at the root (provide the description program or not, about 4
   lines less), or keep the reference as the documented boundary.

## Checked and left

- **`READ_RETRY`** in
  `packages/harness/src/controllers/session/currentValues.ts`: already
  Effect's own `Schedule`.
- **The shared repository root worked out by hand** in
  `packages/harness/src/controllers/session/appStateStore.ts`, where
  `git rev-parse --git-common-dir` answers: a submodule would be keyed
  differently, so it is a decision, not a cleanup.
