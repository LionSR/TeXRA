# SDK surface: what the 2026-12-03 sweep left open

Date: 2026-12-03
Status: proposed

## Public signatures

The problem this part of the sweep fixed: public signatures in
`config/api-reports/` that an embedder would trip on, from a failure
channel declared `Error` over known tagged errors to options every caller
sets the same way. What landed: `requestToolEditApproval` and
`approvedWriteConflict` name their failures; the conversation formatter
takes whom its text is for (`ConversationFormatOptions` gone);
`executeCommand` streams through one `onOutput` (`onStdout`, `onStderr`
and `buffer` gone); `PresentationEventHandlers` takes its result type
alone; `readStorageInventory` and `InstalledPlugins.review` return their
named types; about 140 public names gained the TSDoc they lacked.

### Open

1. **[LANDED 2026-12-04, see
   [2026-12-04-agent-sdk-readiness-left-open.md](2026-12-04-agent-sdk-readiness-left-open.md).]
   `HeldRun.modelSwitchDisabledReason` fails only with
   `RouteUnavailable`.** The root declares `Error`
   (`packages/harness/src/effect/sessionReads.ts:92`); its one
   implementation is `RunControls.modelSwitchDisabledReason`, typed
   `RouteUnavailable` (`packages/harness/src/agent/runtime/runs.ts:18`).
   `RouteUnavailable` is exported from `./host` only
   (`packages/harness/src/host.ts:175`), and `./host` states that no
   signature on another entry names a type only it exports
   (`packages/harness/src/host.ts:12`). Proposed: export
   `RouteUnavailable` from the root beside the session's errors and narrow
   the member. A root-surface decision.
2. **`JsonStore.open` and `JsonStore.set` fail with a hidden error.** Both
   declare `Error` (`packages/harness/src/platform/defaults/jsonStore.ts:185`
   and its `set`), where the only failure is the file-local tagged
   `JsonFileFailed`; a comment there says the class is kept off the
   surface on purpose. Proposed: export `JsonFileFailed` from `./node` and
   name it on both, so a caller can `catchTag` it. `ConfigStore.set` stays
   `Error`: it is the port the JSON and memory stores
   (`packages/harness/src/platform/defaults/memoryConfigProvider.ts:15`)
   implement.
3. **[LANDED 2026-12-04, see
   [2026-12-04-agent-sdk-readiness-left-open.md](2026-12-04-agent-sdk-readiness-left-open.md).]
   `SubscriptionPreference.set` declares `ConfigWriteFailed | Error`.**
   It returns `Settings.set`
   (`packages/harness/src/model/subscriptionAccess.ts:50`), which fails
   with `ConfigWriteFailed | StateWriteFailed`
   (`packages/harness/src/shared/config/settings.ts:240`). Proposed: name
   that union. Left for the owner: the subscription signatures were out of
   this sweep's scope.
4. **`SubscriptionSessionStatus` restates two fields of
   `SubscriptionSession`, mutable.** `email?` and `accountId?`
   (`packages/llm/src/oauth/subscriptionCoordinator.ts:65`) are the
   session's own optional fields. Proposed: `Pick` them from
   `SubscriptionSession` beside `signedIn`, readonly. Sign-in surface, out
   of this sweep's scope.
5. **Landed 2026-12-06: `scripts/check-api-report.mjs` summarizes a row
   written as an object literal with no comment of its own by its
   `description`; fifteen rows on `./schemas` gained a summary.**
   **The settings row constants on `./schemas` carry no TSDoc.** Thirteen
   rows (`MOONSHOT_REGION_SETTING`,
   `packages/harness/src/shared/state/providerSettings.ts:63`, and the
   rest) state their `title` and `description` as data, which the
   reference does not show. Proposed: docgen renders a row's `description`
   as its summary, rather than each row restating it in a comment. A
   docgen change (`scripts/check-api-report.mjs`).
6. **`deleteStorageInventory`'s result names `failed` twice.** Its inferred
   item type is a union with two identical `failed` members (the
   `./host` report). Proposed: one named result item type beside
   `StorageInventory`, which would be a new public name, so it waits for a
   caller that names it.

### Checked and left

- **`Session.view.read`, `Session.listRuns`, `Session.deleteRuns`
  (`Error`).** A window of the background service holds a plain `Session`
  whose members answer over RPC
  (`packages/texra/src/controllers/server/serviceSession.ts:534`), so the
  port's hosts fail differently. The same holds for `RunRecords`,
  `ChildRunsShape`, `RunInbox`, `ProcessTurn`, `ApprovalHandler`,
  `HostPresentation`, `StartInProject` and `ConfigStore`, and for a tool's
  own `execute` (`DefineToolOptions`).
- **`helperCall`'s `{ retries, runModel }`.** Of its two callers one passes
  both (`packages/harness/src/agent/runtime/sessionDescription.ts:142`)
  and one neither, but for unrelated reasons: no retry because a label is
  not worth holding a run's end, the run's model as the helper fallback.
  Merging them would make one decision stand for another.
- **Options one caller varies.** `decideRunModel`'s `isRunnable` (one of
  three callers), `presentRunFailure`'s `prefix` (one of four),
  `inheritedEnv`'s `keep`, `stripControlCharacters`' `replacement`,
  `setLogSink`'s `trusted`, `envFlag`'s `env`, `modelPickerChanges`'
  `fields`, `readModelOptions`' `models`, `chooseReasoning`'s options and
  `retryTransientFetch`'s `onFailedAttempt`: each is set differently by
  different callers.
- **`MessageType` beside `LogMessageType`.** Not one type: a `log` row's
  set leaves out `toolUse`.
- **`ProviderRegion`.** `keyof RegionalBaseUrl` with a name, not an alias
  of another export.
- **`hint`, `requestRates`, `MODEL_CONFIGS`.** Re-exports of `llm-zoo`,
  whose signatures are the dependency's.
- **`machineGit`'s inferred result.** Its type has no public name to
  derive from.
