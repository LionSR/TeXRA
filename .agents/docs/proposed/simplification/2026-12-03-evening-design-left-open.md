# The largest design problems: what the 2026-12-03 evening sweep left open

Date: 2026-12-03
Status: proposed

## Session composition

The part over how a session is composed, opened, read and closed: the
public `Session`/`LocalSession` and the programs behind them
(`packages/harness/src/effect/`), the session's composition
(`packages/harness/src/controllers/session/sessionLayer.ts`,
`sessionOwners.ts`, `sessionStore.ts`, `sessionInputsLayer.ts`), the
publisher (`SessionEvents`), and the app's session opens
(`packages/texra/src/controllers/session/openProjectSession.ts`). The
problem it looked for is a session fact with two owners. Two files the
fixes below need, `sessionOwners.ts` and `processLayer.ts`, were changed
by an open PR (#15358) and were left alone, so most of what was found is
recorded here rather than landed.

Landed:

- Whether the session's publisher has closed has one owner,
  `SessionEvents.closed`. The store kept a second flag (`doorsShut`), set
  right after the publisher's, and handed it to the trace sink as a third
  input (`RunTraceInit.closed`); the store now forwards the publisher's,
  and the trace reads it from the publisher it already held. The store's
  `close` no longer claims to drain anything.
- Four statements that named the internal `SessionOwner` as what hosts
  open sessions through, and what a root launch requires, now name
  `Sessions` (root and harness `AGENTS.md`, `agent/runtime/runs.ts`,
  `agent/runtime/rootLaunch.ts`).

Open, in the order worth taking:

1. **One interface, two services: `SessionOwner` and `Sessions`.**
   `SessionOwner` (`packages/harness/src/agent/runtime/rootLaunch.ts:71`)
   has `open`, `list`, `close` and `closeAll`; `Sessions`
   (`packages/harness/src/effect/processLayer.ts:112`) has the same four
   plus `projects`, and `makeSessions`
   (`packages/harness/src/effect/sessionPrograms.ts:233`) only forwards
   them: `close` is `owner.close(roots.storage)`, `closeAll` is
   `owner.closeAll`, `list` and `open` map the owner's context through
   `sessionOf`. The owner's `open`, `close` and `closeAll` have exactly
   one caller, `makeSessions` (grep `owner.open|owner.close`); the test
   kernel reads only `owner.list`, to find a session's internal context
   (`sessionHandleOf`, `src/test-kernel/support/testKernel.ts:376`).
   Proposed: the session map's owner layer
   (`sessionOwnerLayer`, `sessionLayer.ts:414`) builds `Sessions` itself,
   and `SessionOwner` shrinks to the one internal read the kernel and
   `Sessions.projects` need (the open sessions' contexts), or goes, with
   the kernel finding a context through the same map. It deletes the
   forwarding half of `makeSessions` and three owner members. Needs
   `processLayer.ts`, which #15358 changes.
2. **What an open asks for is stated twice, in two vocabularies.** The
   public `OpenOptions` (`persistent`, `answeredFromView`,
   `packages/harness/src/effect/sessions.ts:77`) is translated by negation
   into the internal `SessionHandleInit` (`ephemeral`,
   `approvalPromptsUnavailable`,
   `packages/harness/src/agent/runtime/SessionHandle.ts:28`) at its one
   producer (`sessionPrograms.ts:251-252`); its readers are
   `sessionLayer.ts:115,183` and `sessionOwners.ts:179`. Proposed:
   `SessionHandleInit` is `{ roots } & OpenOptions`, read in the public
   words, and the translation goes. Needs `sessionOwners.ts`.
3. **The session's roots are handed to its owners by hand, beside the
   graph that holds them.** The session graph provides the opener's
   `WorkspaceRoots` as `SessionWorkspace` (`sessionLayer.ts:133`), and the
   owners program adds the same value as `SessionRoots`
   (`sessionOwners.ts:167`), then passes `roots.storage` again to
   `makeSessionStore` (`:137`), `deletionCollector` (`:140`) and
   `makeSessionViewAccess` (`:142`, which reads its other inputs from that
   same graph), and `roots` to `SessionRunRegistry`
   (`:262`), whose one read of it is the workspace's environment for a
   run's fork (`runRegistry.ts:672`), which the context it forks on
   (`services`, holding `SessionRoots`) already carries. Proposed: each
   of those reads `SessionWorkspace` or `SessionRoots` where it runs, and
   `RunRegistryInit.roots` goes. Needs `sessionOwners.ts`.
4. **"The store was moved aside" is said by each host, with an option for
   it.** `LocalSession.storeMovedAside` is read and worded in four places:
   the GUI windows (`openProjectSession.ts:141`, a warning), the
   background service (`packages/texra/src/controllers/server/serve.ts:231`,
   a log line and a `requestShowInstruction` notice), the CLI's platform
   (`packages/cli/src/runtime/platform/initPlatform.ts:197`, stderr) and
   the chat TUI (`packages/cli/src/chat/tui/runChatTui.tsx:165`, a
   transcript notice), which the platform's `presentsStoreMovedAside`
   option (`initPlatform.ts:54`, set by `commands/chat.ts` and
   `commands/setup.ts`) keeps from printing twice. Every local open goes
   through `openLocalSession` (`openProjectSession.ts:158`), and a
   session's notices already wait for the next host that presents
   (`Interactions.emit`). Proposed: `openLocalSession` emits the notice
   once, as the service does, and the four readers and the option go.
   Needs a decision: it changes what a host shows (a GUI window's warning
   becomes an instruction notice; a headless CLI command prints it through
   its presentation host, as an NDJSON record in NDJSON mode; a command
   that attaches no host never shows it).
5. **The session view hands every reader a writable ref.**
   `SessionViewAccessShape.ref`
   (`packages/harness/src/shared/session/sessionViewAccess.ts:20`) is the
   update fiber's `SubscriptionRef`, documented as written only by that
   fiber; every reader takes `SubscriptionRef.getUnsafe(ref)` or `get`
   (eleven sites, among them `runGrants.ts:206`, `requests.ts:323`,
   `sessionReads.ts:186`, `runHandle.ts:156`, `sessionPrograms.ts:147`).
   Proposed: the shape carries `current: () => SessionView` beside
   `changes`, and `ref` leaves it. It touches the approval modules, which
   changed yesterday.

Checked and left:

- `sessionOwners.ts:221` and `:245` (yesterday's `:225`, `:249`) still
  capture `Effect.context<RunServices>()` whole for the run forks; the
  references the process provides above them (log level, tracer, loggers)
  are why, and nothing changed.
- `SessionRunRegistry`'s `'open' | 'closing' | 'disposed'`
  (`runRegistry.ts:223`): the two closed states differ only in the
  refusal's message, but a suite pins the disposal wording
  (`src/test-kernel/agent/runtime/SessionHandle.vitest.ts:93`) and the
  close is still two moments (the close's interrupt, then the scope's
  release); not worth a message change.
- `rootLanes` (`sessionLayer.ts:170`), a module-level map: refused as a
  reference (`M7-file-lanes-as-references`); two layers opening one root
  must meet on one lane.
- `heldRun` (`packages/harness/src/effect/sessionReads.ts:108`) and the
  `SessionViewService`/`SessionViewAccess` split: refused or checked
  before (`SESSION-one-view-service`, 2026-12-01 layers note).
- The extension registers `Sessions.closeAll` twice on its activation
  scope (`packages/extension/src/extension.ts:202`, `:497`): the first
  closes the project scope after the sessions even when activation failed
  before the second was registered; a host's own ordering.
- `openLocalSession` taking `sessions` as a parameter: the service's
  project lookup runs where no `Sessions` is in context (`serve.ts:150`).
- `readSessionView` and `SessionViewAccess.read` both apply one replay to
  a fresh updater; the access reads through `SessionInputs` because
  `shared/` may not import the controllers' `readReplay`.

## The script sandbox

Scope: the code sandbox (`packages/harness/src/agent/codeSandbox/`: the
QuickJS realm's `bridge.js`, `worker.ts`, the host's `codeSandbox.ts`), the
`script` tool and its door (`packages/harness/src/tools/codemode/`,
`ScriptDoor` in `packages/harness/src/agent/runtime/RunCall.ts`, `scriptDoor`
in `packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`), script
deliveries (`packages/harness/src/agent/runtime/scriptRun.ts`) and the
program file readers where they feed the sandbox. Read against `main` at
`a7e0e91`, after the consolidation audit's one throw shape (#15356).

The problem behind what landed: facts about one script call were decided in
more places than own them. These landed in the PR that adds this note:

- The code sandbox serves its own Node worker platform: its spawner starts a
  Node worker thread, so `CodeSandbox.layer` asking for a `WorkerPlatform`
  only made every provider supply the one that works (`codeSandboxLayer`
  and two suites' provisions are gone).
- The script door opens on its script once (`RunCallShape.scriptCalls` takes
  the script's source and title), each catalog entry carries the positional
  field of a script global (no `globals` list beside the catalog), and
  `call(op, answer?)` is its one method (`answer` is gone).
- A script's host functions (`searchTools`, `describeTool`) are one table in
  the script tool and answer through the result's `value`, so the guest's
  answer has one rule and the stringify-then-parse round trip of the
  search list is gone. Stored rows: such a call's `tool.result` holds
  `value`, not `output`.
- A background script's end delivery reads its rows, the view and the clock
  once (`scriptRunSummary`, which read them again per summary, is gone).
- `ScriptCall` is the stored background record's type less its `kind`.
- A script that ends without its value is one sandbox error, `ScriptFailed`,
  whose message is the text the tool wrote (frames included); the three
  kinds the tool only worded are gone.

Open, in the order worth taking:

1. **A host function's call is a `script.call` row with a card id no card
   uses, and its readers tell it apart by its name.** `answerScriptCall`
   mints a `logId` for every call it records, a host function's included
   (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts:727`), though
   that call opens no card; `scriptRunCalls` then drops such calls by the
   `name()` spelling the realm gives them
   (`packages/harness/src/agent/runtime/scriptRun.ts:80`, from
   `packages/harness/src/agent/codeSandbox/bridge.js:66`). Proposed: the
   `script.call` payload records a host function's call with no `logId` (a
   nullable field) and `scriptRunCalls` drops the calls without one, so the
   `name()` spelling is read only where the realm writes it and the script
   tool reads it (`packages/harness/src/tools/codemode/ScriptTool.ts:138`,
   `:228`). It changes the `script.call` row's shape, so it needs the row
   version bump `packages/harness/AGENTS.md` "Storage format" describes.
2. **The `builtIn:` specifier is spelled at each site that names a listed
   module.** The step's module table writes `builtIn:<name>` for every
   plugin's `scriptModules` (`packages/harness/src/tools/sessionTools.ts:384`),
   a listed program's generated script imports `builtIn:<name>`
   (`packages/harness/src/agent/runtime/programRun.ts:45`), and
   `describeTool` falls back to it for a bare name
   (`packages/harness/src/tools/codemode/ScriptTool.ts:122`); the goal
   strategy setting checks the same prefix by pattern
   (`packages/harness/src/shared/state/stateSettings.ts:171`). Proposed: one
   exported specifier builder beside `Plugin.scriptModules`
   (`packages/harness/src/tools/plugins.ts`), read by the three code sites.
   Left because it adds an export to delete three template literals, and
   `sessionTools.ts` and `programRun.ts` sit outside tonight's area.
   **Landed 2026-12-04**: `scriptModuleSpecifier` and
   `ScriptModuleSpecifierSchema` in
   `packages/harness/src/shared/schemas/runRecords.ts`, not beside
   `Plugin.scriptModules`: the settings row sits in a lower layer than
   `tools/`.
3. **A run offered `program` without `script` is told the programs by two
   app plugins** (2026-12-01 note, "The agent runtime", item 1): unchanged.
   It needs the plugins' `prompt` sections removed, which this part stays
   out of.
4. **Two readings of where a script's call stands.** The delivery and the
   `executions` tool read a four-value status from rows
   (`statusOf`, `packages/harness/src/agent/runtime/scriptRun.ts:46`), the
   transcript a nine-value one from cards
   (`statusOf`, `packages/harness/src/shared/transcript/scriptStage.ts:161`),
   item NM10 (a) of `.agents/docs/proposed/architecture/2026-11-07-red-flags-round-3-plan.md`.
   The transcript row model changed yesterday and was out of scope.

Checked and left:

- **The realm's failures cross as JSON text.** The worker turns a failed
  call into `{ name, message }` JSON that the bridge parses
  (`packages/harness/src/agent/codeSandbox/worker.ts:325`,
  `packages/harness/src/agent/codeSandbox/bridge.js:130`), and a script's
  throw comes back the same way (`bridge.js:84`, `worker.ts:213`). The
  bridge states that only JSON text crosses the realm boundary, and the
  realm cannot import a schema: the worker decodes what crosses once, with
  `ThrownFields`. Passing two strings instead would save one parse per
  failure and break the stated rule.
- **The worker's fatal `Deferred`.** `WorkerRunner.run` drops its handler's
  failure (`Effect<void, WorkerError, R>`), so the race with a `Deferred` is
  how a malformed host message ends the worker.
- **`ScriptRequest`'s optional `globals`, `modules`, `onLog`,
  `onDelivered` and `cpuBudgetMs`.** The script tool sets the first four;
  two suites omit them, and `cpuBudgetMs` was refused on 2026-11-30 (the
  suite reaches the budget error without a 30-second loop).
- **The log tail kept by both the worker and the tool.** The worker bounds
  what one step sends across the thread; the tool keeps the tail across
  steps, and a wall-clock timeout ends the script without a last report,
  so the host needs its own.
- **The two program listings** (the step's, `packages/harness/src/agent/runtime/loop/step.ts:324`,
  and `programsNow`, `packages/harness/src/agent/runtime/programRun.ts:139`):
  the step lists from the installed plugins its step pinned, `programsNow`
  from a fresh read; one table would change which read a listing follows.

## MCP and third-party tools

The part over `packages/harness/src/tools/mcp/`, the third-party gate
(`packages/harness/src/tools/thirdPartyTool.ts`), the native loader's
`hostRun` (`packages/harness/src/tools/nativePlugins.ts`) and the catalog
modules where they hold MCP servers (`liveTools.ts`, `sessionTools.ts`,
`pluginCatalog.ts`) gave these facts one owner on the branch that adds this
section: what the host imposes on a tool it did not write, the approval
command and the call deadline, applied by one wrapper (`thirdPartyTool`)
instead of two helpers each source paired by hand; a held server's catalog
entries, built once by the server pool from the plugin it holds and answered
as the `HeldPlugins` a run reads, instead of re-made by a step and reshaped
by the session catalog; the session's server pool, carried by the process
catalog as one effect instead of the spawner and loader that only built it;
and the third-party deadline, which the `plugin_manager` description now
reads instead of restating. Items 1 to 4 of the 2026-11-28 evening note's
"Plugin system" were re-read on this commit and stand as written.

1. **An installed plugin's server name can break the tool-name grammar.**
   `mcpServersOf` (`packages/harness/src/common/plugins/pluginManifest.ts:399`)
   names each server `plugin_<plugin>_<server>` and validates only the two
   parts: the plugin name against `ServerNameSchema`
   (`packages/harness/src/common/plugins/mcpServers.ts:95`, at most 32
   characters) and the server's own name against the same schema. The
   joined name is checked against nothing, and two of its shapes are misread
   by the one parser, `mcpServerOfToolName`
   (`packages/harness/src/shared/tools/toolDisplayName.ts:25`):
   - a server named `_x` (allowed: no `__`, no trailing `_`) gives
     `plugin_p__x`, so its tool `mcp__plugin_p__x__echo` parses as server
     `plugin_p`;
   - the joined name can reach 72 characters, and `mcpToolName`
     (`packages/harness/src/tools/mcp/mcpServer.ts:101`) cuts a name past 64
     to 51 characters plus a hash, which for a server part longer than about
     45 characters drops the `__` after it, so the tool parses as no MCP
     tool at all.

   Either way a plugin agent's `mcp__<server>__*` and an exact declaration
   miss the tool (`expandDeclared`,
   `packages/harness/src/agent/runtime/agentToolResolution.ts`), and the
   transcript labels it by its raw name. Proposal: check the joined name
   against the grammar where it is built (refuse a server whose joined name
   contains `__` or is longer than leaves room for a tool name), so a plugin
   that would be misread is refused with its reason at install. Needs a
   decision: it refuses plugins that load today, and the shorter limit
   changes which names are accepted.

2. **A native tool's output is not capped before it is stored.** An MCP
   tool's result text goes through `capToolResultText` before it becomes the
   call's result (`resultText`, `packages/harness/src/tools/mcp/mcpServer.ts:147`),
   as that function's comment asks of a tool whose output comes from outside
   the process; a native plugin's tool result passes `hostRun` unchanged and
   is stored whole, capped only as the model reads it. How a third-party
   tool's output is shaped is then decided per source. Proposal: apply the
   cap to every result in `thirdPartyTool`, and drop it from `resultText`.
   It changes the stored result of a native tool that returns more than
   200,000 characters, so it waits for the owner's word.

### Checked and left

- **The MCP tool-name build beside its parser.** `mcpToolName` hashes with
  `truncatedHexId` (`node:crypto`, `packages/harness/src/utils/core/idHash.ts`),
  and `toolDisplayName.ts` is browser-safe, so the build cannot join the
  parse there; the 2026-12-01 layers note already gave the parse one owner.
- **`pluginAgents` testing `MCP_TOOL_PREFIX` instead of
  `mcpServerOfToolName`**
  (`packages/harness/src/agent/runtime/delegation/pluginAgents.ts:92`). The
  two differ for `mcp__x` with no tool part: kept today and refused loudly at
  launch, it would be mapped as a Claude tool name and dropped.
- **The server's revision and its trust digest hashing a server twice**
  (`mcpPlugin`, `packages/harness/src/tools/mcp/mcpConfig.ts:160`;
  `pluginDigest`, `packages/harness/src/common/plugins/pluginDigest.ts:296`).
  They are two identities over different fields (the trust digest adds the
  external files, the revision the env names and `cwd`), and both byte
  sequences are recorded: one per offered tool, one per trusted plugin.
- **`InstalledPluginLoad.envKey` optional**
  (`packages/harness/src/common/plugins/pluginTrust.ts:403`), read by the
  catalog behind an `undefined` test (`packages/harness/src/tools/pluginCatalog.ts:96`)
  that only holds when no plugin loads. Moving the server revisions onto
  `LoadablePlugin` would move `mcpPlugin` into `common/` and touch its seven
  readers for one branch.
- **The failed-start set, the server lifecycle and the client.** The pool's
  `RcMap` with its failed-start map and the `effect/ai` `McpClient` are
  refused or adopted in `.agents/docs/refuted-candidates.json`
  (`MCP-failed-start-rcmap-lookup`, `EFF-ADOPT-mcp-client`); the start's own
  scope in `acquireMcpServer` is what lets a failed start answer a value and
  stop its process.
- **One wording for a configured and an installed server's failed start.**
  The run's resolution appends "its tools are not offered" to a configured
  server's failure; a step reports an installed one's as read. Making them
  one changes transcript text.
