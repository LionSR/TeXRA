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
- `FoundImageTool` (`packages/harness/src/agent/runtime/run/img.ts:44`): a
  `Ref` of one answer read from runs, which no layer of its own serves; the
  same trade.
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
