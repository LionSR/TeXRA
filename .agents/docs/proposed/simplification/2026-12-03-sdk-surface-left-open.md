# Public SDK signatures an embedder would trip on: open items

Date: 2026-12-03
Status: proposed
Origin: a one-off sweep on 2026-12-03 of the public signatures in
`config/api-reports/`, looking for failure channels declared `Error` over
known tagged errors, options every caller sets the same way, and types that
restate another export. Four of its six open items have landed since; this
note keeps the two that have not, and the candidates it examined and declined.

## Open

Both need an owner's decision, because each changes a published surface.

1. **`JsonStore.open` and `JsonStore.set` fail with an error a caller cannot
   name.** Both declare `Error`
   (`packages/harness/src/platform/defaults/jsonStore.ts`), where the only
   failure is the file-local tagged error `JsonFileFailed`. A comment on
   `open` says the class is kept off the surface on purpose. Proposed: export
   `JsonFileFailed` from `./node` (`packages/harness/src/node.ts`) and name it
   on both, so a caller can `catchTag` it. That overrides a stated design
   choice, so it is the owner's call. `ConfigStore.set` stays `Error` either
   way: it is the port the JSON store and the memory store
   (`packages/harness/src/platform/defaults/memoryConfigProvider.ts`) both
   implement.
2. **`SubscriptionAccountStatus` writes out two fields of
   `SubscriptionSession`.** `email?` and `accountId?`
   (`packages/llm/src/oauth/subscriptionCoordinator.ts`) are the session's own
   optional fields, restated on the per-account status. Proposed: pick them
   from `SubscriptionSession` beside `key` and `signedIn`. The finding was
   first recorded against `SubscriptionSessionStatus`, which has since become
   a list of these account rows; the fields are now readonly, so only the
   restatement is left. It is a change to the `@texra-ai/llm/node` sign-in
   surface and small enough to wait for other work on that file.

## Checked and left

- **`Session.view.read`, `Session.listRuns`, `Session.deleteRuns` declare
  `Error`**: a window of the background service holds a plain `Session` whose
  members answer over RPC
  (`packages/texra/src/controllers/server/serviceSession.ts`), so the port's
  hosts fail differently. The same holds for `RunRecords`, `ChildRunsShape`,
  `RunInbox`, `ApprovalHandler`, `HostPresentation`, `ConfigStore` and a
  tool's own `execute`.
- **`helperCall`'s `{ retries, runModel }`**
  (`packages/harness/src/agent/runtime/helperModel.ts`): one of its two
  callers passes both and one neither, for unrelated reasons (a label is not
  worth holding a run's end; the run's model is the helper fallback). Merging
  them makes one decision stand for another.
- **Options one caller varies** (`decideRunModel`'s `isRunnable`,
  `presentRunFailure`'s `prefix` and the like): each is set differently by
  different callers, so none is a decision the code could make itself.
- **`ProviderRegion`** (`packages/llm/src/providers/planUsage.ts`):
  `keyof RegionalBaseUrl` with a name, not an alias of another export.
- **`hint`, `requestRates`, `MODEL_CONFIGS`** (`packages/llm/src/index.ts`):
  re-exports of `llm-zoo`, whose signatures are the dependency's.
- **`machineGit`'s inferred result**: its type has no public name to derive
  from.
