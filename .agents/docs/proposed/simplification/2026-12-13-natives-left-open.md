# Code a built-in, Effect, SQLite or a dependency covers: open items

Date: 2026-12-13
Status: proposed

Origin: the Sunday sweep for hand-written code and dependencies that a Node
built-in at the engine floor, an Effect 4 module or service, SQLite or a
dependency a package already has would cover. It ran on 2026-11-29,
2026-12-06 and 2026-12-13 over the harness, llm, the app, the three hosts
and the scripts, and each run found the class near-exhausted. This note
replaces the three notes those runs wrote, whose text is in git history.
Every item below was checked against the tree on 2026-12-15.

## Open

Each item waits on a decision.

1. **llm's `sortedJson`** (`packages/llm/src/api/continuation.ts`, read
   there and in `packages/llm/src/api/failureReply.ts`) is a hand-written
   stable stringify. `safe-stable-stringify`, which the harness already
   depends on, gives the same text for every JSON value (it sorts keys by
   code unit) and differs only where the current code throws: a bigint or a
   cycle. The swap adds `safe-stable-stringify` to `@texra-ai/llm`'s
   published dependencies, which is the owner's call. Stored continuation
   anchors hash this text, so it must stay byte-identical.
2. **A card opened while its tool runs loses the log's summary and
   output.** `openToolCard`
   (`packages/harness/src/agent/trace/TraceEmitter.ts`) emits a `tool.start`
   with the tool name, input and card only
   (`packages/harness/src/shared/schemas/traceEvent.ts`), and the transcript
   builds the open card from those alone
   (`packages/harness/src/shared/session/transcriptUpdate.ts`); a log's
   `summary` and `output` arrive with its first `tool.end`.
   `ClaudeBackgroundTaskTracker.replace`
   (`packages/texra/src/tools/agentCli/claudeAgentBackgroundTasks.ts`)
   works around it by updating its card with the log it opened it with, so
   the first snapshot's task list shows; the Codex item cards
   (`packages/texra/src/tools/agentCli/codex.ts`) and Claude Code's tool
   cards (`packages/texra/src/tools/agentCli/claudeAgent.ts`) show no
   summary or output until their next event. Proposed: `openToolCard` states
   an in-progress log's summary and output when it opens the card, and the
   tracker becomes a one-card `StreamedToolCards`
   (`packages/texra/src/tools/agentCli/agentCliShared.ts`). The general fix
   changes the events every streamed card writes: either a field on
   `tool.start`, which is a stored row, or one more event for every card
   opened in progress. That is the decision.
3. **The cold listing decodes rows it then drops.** The replay read in
   `packages/harness/src/controllers/session/databaseLayer.ts` selects every
   `listing_entry` row and keeps the display rows in JavaScript
   (`.filter(isDisplayRow)`): a listed kind that is not a display row is
   decoded on every cold read (its blob inflated) to be dropped. A `WHERE`
   on the display kinds would not read them, but a wide read is also how
   the listing meets a damaged row and marks its run unreadable, so a row
   damaged after the projection read it would no longer mark its run in a
   cold view. Needs a decision on whether damage
   is found by the listing at all.
4. **The history query store reads whole histories for four kinds.**
   `HistoryQuery.feed`
   (`packages/harness/src/agent/runtime/historyQuery/HistoryQuery.ts`) reads
   every history row of each run, and `callWrites` uses only
   `model.message`, `script.call`, `tool.intent` and `tool.result`; rows
   past the query's commit are read and dropped. Reading those four kinds
   through `readAggregate` would skip the rest, but the read is strict: a
   damaged row of any history kind marks the run's calls missing today,
   which a four-kind read would no longer meet. The commit bound also needs
   a `commit` bound on the aggregate read. Same decision as item 3.
5. **`http-status-codes` has one use in the harness**: `reasonPhrase`
   (`packages/harness/src/shared/schemas/errors.ts`), which words a model
   failure's status for the failure message and the transcript row
   (`packages/harness/src/shared/transcript/projectTranscriptRow.ts`). Both
   are in the browser closure of `@texra-ai/worldline/schemas` and
   `/transcript`, so `node:http` `STATUS_CODES` is out, and its phrases
   differ from the package's anyway. The dependency goes only if llm's
   verdict records the vendor reply's own status text beside `status`,
   which adds a stored field and changes the words a failure shows.

## Checked and left

### Dependencies kept

- **`pathe`**: the path helpers are in the browser closure; `node:path` is
  not.
- **`lru-cache`**: the UI and TUI sites read synchronously and the markdown
  cache is bounded by size; Node has no LRU. `FoundTools`
  (`packages/texra/src/utils/system/binaryResolver.ts`) is one such cache,
  read from probes, LaTeX builds and Lean, which no one plugin layer
  serves, so an Effect `Cache` would need a process service every caller
  provides.
- **`ipaddr.js`**: `node:net` `BlockList` is a deny list; the fetch tool
  denies everything but `unicast` and needs the total classification.
- **`is-wsl`**: Node has no WSL test, and the package's container exclusion
  is the behavior.
- **`write-file-atomic`**: Node has no atomic replace that keeps the
  target's mode and owner and follows a symlinked target.
- **`mime-types`, `image-size`, `turndown`, `postal-mime`, `diff`, `which`**:
  no built-in covers them.
- **`safe-stable-stringify`**: `JSON.stringify` does not sort keys, and the
  id hash reads the output.
- **`glob` in the app**: `fs.glob` lacks `hasMagic`, `magicalBraces` and
  `windowsPathsNoEscape`.
- **`undici`**: Node's bundled one rejects this package's dispatchers, and
  the proxy policy needs `EnvHttpProxyAgent`.
- **`ws`**: Node's global `WebSocket` gives no failed handshake's status,
  `ping` or `terminate`.
- **`semver` in the CLI bundle script**: `minVersion` of the engines range,
  which Effect's `SemVer` lacks.
- **`@anthropic-ai/claude-agent-sdk`, `@openai/codex-sdk`**: the Codex and
  Claude Code plugins exist; removing them is a feature decision.

### Effect

- **The services read with `Effect.serviceOption` as `Context.Reference`s**
  (`RunCall` in the tool guard, `AppNamespace`, `ModelFetch`): none has a
  default value. Absent means the service is not there, and the other
  readers require it; `ModelFetch`'s fallback is built from the run's
  project, so it cannot be a constant.
- **`Effect.timed` for the `startedAt` and elapsed pairs in
  `packages/harness/src/tools/bash.ts`**: it reads the monotonic clock in
  nanoseconds where the sites read wall-clock milliseconds, so the stored
  `wallTimeMs` turns fractional.
- **`readJsonFile`
  (`packages/harness/src/common/plugins/pluginManifest.ts`) onto
  `Schema.fromJsonString`**: its two failures say different things, which
  one decode would merge.
- **`Effect.timeoutOrElse` with an `orElse` that only fails**: Effect 4 has
  no `timeoutFail`.
- **`Date.parse` in `packages/llm/src/providers/planUsage.ts` and
  `retryAfterMsOf` (`packages/llm/src/errors.ts`) as `DateTime`**:
  `DateTime.make` parses with the same `Date` parser, and `retryAfterMsOf`
  is a pure function with no `Clock`.
- **`HttpAgents`
  (`packages/harness/src/platform/defaults/longRunningModelTransport.ts`)
  and `ContentHashes`
  (`packages/harness/src/common/plugins/pluginDigest.ts`) as `Cache`s**: a
  synchronous memo of a synchronous constructor, and a bounded memo inside
  the digest's own walk; neither is a shared lookup.
- **`decideVerdicts`' reads**
  (`packages/harness/src/model/computeModelOptions.ts`): `Effect.cached`
  per provider within one call already.
- **The WebSocket frame buffer**
  (`packages/llm/src/api/openaiResponsesWebSocket.ts`): a
  `Stream.fromIterableEffectRepeat` would hide the buffer, and the turn's
  end reads it to reject data buffered past the terminal event.
- **`refuseAmbientHeaders` through `Config`**
  (`packages/llm/src/api/transport.ts`): the provider SDKs read
  `*_CUSTOM_HEADERS` from the live `process.env`, while a `ConfigProvider`
  copies the environment once. A `Config` read would miss a variable set
  after that copy, which the SDK still sends.
- **`Record.map` in `packages/harness/src/logger/redaction.ts`**: it copies
  own symbol-keyed properties, which `Object.fromEntries` drops, so
  redacted Effect errors would log differently. **`Record.mapKeys` in
  `packages/harness/src/controllers/session/rowCodec.ts`** is exact but
  longer than the loop.
- **`path.posix.normalize(normalizeFilePath(x))`**
  (`packages/harness/src/common/storage/storageLayout.ts`,
  `packages/harness/src/common/storage/fileLocation.ts`): pathe's
  `normalize` also uppercases a drive letter, so it is not exact.
- **Effect `ChildProcess` for `spawnService`**
  (`packages/texra/src/controllers/server/client.ts`): the service is
  spawned detached so it outlives the window that started it; Effect's
  child process belongs to a scope that kills it on close. The
  `existsSync` check of the bundle in the same file runs before any
  `FileSystem` is in reach.

### SQLite

- **`listRuns` reads each run's facts with one statement per run**
  (`packages/harness/src/agent/storage/runListing.ts`): one statement for
  all runs would need the strict per-run failure split back out in
  JavaScript, and on an in-process driver the per-run statements cost no
  round trip.
- **The ancestry reads of a run's grants** (`ancestryRows`,
  `packages/harness/src/agent/runtime/runGrants.ts`): a recursive CTE could
  name the ancestors, but each facts read is a decode of that run's record
  rows either way.
- **`Session.records` reads a run's facts once per field**
  (`packages/harness/src/effect/sessionReads.ts`): each field is its own
  public read, and each is one indexed statement.
- **The subscribed aggregates' rows at a view's replay**
  (`packages/harness/src/controllers/session/sessionInputsLayer.ts`) are
  one `readDisplayAggregate` per subscription; a view subscribes to the few
  runs a window shows.
- **The deletion collector's type check**
  (`packages/harness/src/controllers/session/deletionCleanup.ts`) narrows
  rows SQL selected as `run.removed`; typing the pending deletions as
  markers moves the same check into the store.
- **One blob insert per blob** (`databaseLayer.ts`): blob values are bytes,
  which a `json_each` array cannot carry without hex encoding.
- **The spend projection reads its prior row per priced event**
  (`packages/harness/src/controllers/session/projections.ts`): the sum is
  `sumUsageStats` over the usage record's fields, not a SQL aggregate.
- **The desktop's project lists** (`DESKTOP_PROJECTS`,
  `packages/desktop/src/main/desktopProjectRecords.ts`) are two arrays in
  one current value so one write changes both; rows per project would need
  a format stamp bump for no read that filters them.

### Scripts

- **`statSync(path, { throwIfNoEntry: false })` for `isFile`**
  (`packages/harness/scripts/declarations.mjs`): it answers `undefined`
  only for `ENOENT`; the helper also reads `ENOTDIR` as absent.
- **`pretty-bytes` for `formatBytes` in `scripts/verify-desktop.mjs`**: it
  prints decimal megabytes where the size budget's messages say MiB.

### Effect modules for the protocol, CLI, store and runtime mechanisms

- **`packages/harness/src/tools/jsonRpc.ts` onto `RpcClient` and
  `RpcSerialization`**: Effect has no Content-Length framing, which the Lean
  server speaks, and `RpcClient` needs a static `RpcGroup` where LSP methods
  are open strings. The connection also answers the peer's requests.
- **Shell completions onto effect/cli's `Completions.generate`**
  (`packages/cli/src/commands/completion/`): Effect's generators are static;
  ours complete agent and model names by asking `texra`.
- **`TerminalCapabilities` for color**: it has one `canColor`, from stdout;
  `resolveStreamColor` (`packages/cli/src/runtime/platform/cliContext.ts`)
  answers per stream, and doctor and the progress renderer use stderr's.
- **effect/cli's `Prompt` for `askCliQuestion`**
  (`packages/cli/src/runtime/platform/logSinks.ts`): its terminal writes to
  stdout; ours asks on stderr so stdout stays parseable, and reads piped
  stdin.
- **`expandRootShortcuts` (`packages/cli/src/commands/root.ts`) and the
  `--no-color` scan before the parse as effect/cli features**: effect/cli
  has no rewrite from a flag to a subcommand, and the presenter must exist
  before the parse that reads `--no-color`.
- **`JsonStore` (`packages/harness/src/platform/defaults/jsonStore.ts`)
  onto `KeyValueStore.layerFileSystem`**: Effect's store is one file per
  key, written without a rename; `JsonStore` is one hand-edited JSON object
  with an atomic write and a read-modify-write under the file's lane.
- **`FileSecrets` (`packages/harness/src/platform/defaults/fileSecrets.ts`)
  onto the same**: it would lose owner-only modes, the staged rename with
  its Windows retry, the uninterruptible commit that announces the change,
  and the watch.
- **`AppState` (`packages/harness/src/platform/interfaces.ts`) onto
  `KeyValueStore`**: it needs a transactional update over several keys and
  a stream of changes.
- **Effect's `UserDirectories` for the home directory**
  (`packages/harness/src/utils/system/platformPaths.ts`): it reads `HOME`
  or `USERPROFILE` only, where `os.homedir()` falls back to the passwd
  entry, and TeXRA stores under `~/.texra`, not the XDG directories.
- **`UsageLogService` (`packages/texra/src/telemetry/UsageLogService.ts`)
  onto `Stream.groupedWithin` or `PersistedQueue`**: the sender keeps one
  failed batch with its id for the retry, reads consent at send time and
  sends what is left exactly once on close; it is already `Queue`,
  `Schedule` and a finalizer.
- **The thread cache of `packages/llm/src/api/anthropicThreads.ts` onto
  `Cache`**: it looks up by prefix and removes on read.
- **The update check's daily stamp onto `PersistedCache`**
  (`packages/texra/src/utils/system/updateCheck.ts`): the stamp is a row in
  the SQLite store beside the last notified version; a second backing for
  one timestamp is a loss.
- **Host log sinks onto `Logger.toFile`**: callers with no fiber write to
  the sink, and the desktop's file sink
  (`packages/desktop/src/main/desktopAppLog.ts`) appends synchronously and
  rotates.
- **`packages/harness/src/logger/redaction.ts` onto `Redacted`**: `Redacted`
  wraps a value known to be secret; redaction scrubs free text for key
  shapes.
- **The run registry's entries as a `FiberMap`**
  (`packages/harness/src/agent/runtime/runRegistry.ts`): the fibers already
  live in the session's `FiberMap`; the registry's map holds entry kinds
  with no fiber, and `awaitDrained` waits for one run id, which `awaitEmpty`
  cannot.
- **The `Deferred` on an ending or busy registry entry as a `Latch` or
  `Semaphore`**: a waiter reads the entry again afterwards; a semaphore
  would hand it the run.
- **The registry's fiber observer in `enter` as `Effect.onExit`**: `leave`
  must run once the fiber has exited, and `Effect.onExit` runs before.
- **`withPerKeyLane` (`packages/harness/src/utils/core/perKeyQueue.ts`) as
  `PartitionedSemaphore`**: that shares one pool of permits across its
  partitions.
- **`Pool` or `ScopedCache` for the Lean servers**
  (`packages/texra/src/tools/lean/direct/leanServerPool.ts`): the pool is
  keyed and held by run scope, with no idle timeout on purpose.
- **The connection scope made in `linkService`**
  (`packages/texra/src/controllers/server/client.ts`): it outlives the call
  and is closed on loss; no handle carries the loss signal beside it.
- **`Effect.catchTag('RpcClientError', …)` for the `isRpcClientError`
  guard** (`packages/texra/src/controllers/server/serviceSession.ts`):
  `callService` is generic over its error, so `catchTag` cannot narrow the
  union and the handler does not typecheck.
- **`http-status-codes`**
  (`packages/harness/src/shared/schemas/errors.ts`): Effect's `HttpStatus`
  maps a name to a code and has no reason phrase.

### String order and small consolidations

- **A locale order for the three sorts whose output is hashed**
  (`sortedJson` in `packages/llm/src/api/continuation.ts`, the plugin trust
  digest in `packages/harness/src/common/plugins/pluginDigest.ts`, the
  protocol digest in `packages/texra/src/controllers/server/protocol.ts`):
  they stay code-unit whatever rule listings take, since the bytes are a
  hash input.
- **`CHILD_TOOLS` (`packages/harness/src/shared/transcript/scriptStage.ts`)
  and `DELEGATION_TOOLS`
  (`packages/harness/src/shared/transcript/toolRowSections.ts`) as one
  set**: two predicates that overlap only on `agent` and `program`; `self`
  is a script child and no delegation card, `task` the reverse.
- **One platform key type for `PLATFORM_PACKAGES`
  (`packages/texra/src/tools/agentCli/claudeAgentImport.ts`) and
  `PLATFORM_INFO` (`packages/texra/src/tools/agentCli/codexImport.ts`)**:
  each is keyed by what its vendor's npm packages exist for, two facts that
  coincide today; a shared type would forbid a later difference.
- **`TurnUsage`'s nullable token counts as plain numbers**
  (`packages/llm/src/protocol.ts`): `null` means the provider did not
  report the count, which `anthropicCost`
  (`packages/llm/src/models/turnCost.ts`) reads differently from a reported 0.
- **`Arr.dedupe` for the `[...new Set(…)]` sites and `Arr.sortWith` for
  the inline comparators**: no line saved; the repo uses `Set` in bare
  expressions and `Arr` and `Order` inside pipelines.
