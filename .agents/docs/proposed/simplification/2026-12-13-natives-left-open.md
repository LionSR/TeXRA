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
