# The evening design sweep: open items

Date: 2026-12-07
Status: proposed
Origin: the scheduled evening core-and-architecture sweep. Each evening
from 2026-11-27 to 2026-12-07 it read a few areas of the tree (the run
loop, child runs, session storage, approvals, the transcript, settings,
plugins and MCP, the model options, the llm codecs, the background service,
the GUI hosts, the CLI), landed what it could and recorded the rest. This
note replaces the eleven daily notes, whose text is in git history. Every
item below was checked against the tree when the notes were merged; an item
whose code was gone or already fixed was dropped.

## Open

### Ready to take

These need no design decision. Most were held back only because the file
belonged to another sweep that evening.

1. **A harness suite reaches llm internals by relative path.**
   `packages/harness/test/common/SdkErrorUtils.vitest.ts` imports
   `openaiFailure`, `judgeFailure` and `ModelError` from
   `../../../llm/src/...`. It tests llm's verdict, so it belongs in an llm
   suite.
2. **`texra config edit` restates the headless-flag rejection.**
   `onHeadlessFlags` (`packages/cli/src/commands/_helpers/cliCommand.ts`)
   takes `'reject'` or a scripting form. `config edit`
   (`packages/cli/src/commands/config.ts`) passes a function that throws
   its own `CliUsageError`, because the `'reject'` message names only the
   leaf command (`texra edit`). Giving `selectCliCommand` the command's
   full path lets `config edit` pass `'reject'` and deletes the function.
3. **`plugin_manager list` does not say that a plugin shipping LSP servers
   cannot be enabled.** `listingLine`
   (`packages/harness/src/tools/PluginManagerTool.ts`) prints no line for
   it, while the listing already carries the reason
   (`packages/harness/src/common/plugins/pluginTrust.ts`) and the CLI's
   `plugin` command (`packages/cli/src/commands/plugin.ts`) reports it.
4. **The host-initiated surface actions are declared twice.** The
   `SurfaceAction` union (`packages/texra/src/shared/session/surface.ts`)
   and the wire's `HostSurfaceActionSchema`
   (`packages/texra/src/shared/session/sessionFrames.ts`) both spell
   `select`, `selectOnArrival`, `selectNew`, `draft` and `launch`, with
   different shapes for `draft`; the renderer's root maps one onto the
   other. Deriving the union's host cases from the schema moves code in
   `packages/texra/src/ui/progress/sessionSurfaces.ts`.
5. **The setup launch model is read twice.** The snapshot source works out
   the launch model and keeps only whether one exists (`setupLaunchModelOf`
   in `packages/texra/src/controllers/session/hostSnapshotSource.ts`); Run
   Setup reads it again (`resolveSetupLaunchModel` in
   `packages/texra/src/controllers/onboarding/setupLaunch.ts`). Both sit in
   credential code.
6. **A project open fails with a plain `Error`.** `openProjectRoots`
   (`packages/texra/src/controllers/session/openProjectSession.ts`) fails
   with the config store open's `Error`, so the service's project map and
   its `lookup` (`packages/texra/src/controllers/server/serve.ts`) carry
   `Error`, and a handler words every open failure from `.message` alone.
   The fix is a tagged error at the config store open.
7. **The sign-in provider declares `Error` over failures that have names.**
   `SubscriptionProvider.signIn`
   (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
   declares `Error`, though its failures are the account's
   `SubscriptionFailure`, `LoopbackSignInFailed` and the app's
   `SubscriptionSignInFailed`. `setPreferSubscription` in the same
   interface declares `ConfigWriteFailed | Error`, where `Settings.set`
   fails with `ConfigWriteFailed | StateWriteFailed`. Name both unions.
   Sign-in code, left for the owner.
8. **Google lowers the whole covered prefix to count its steps, twice per
   continued turn.** `invocationInput`
   (`packages/llm/src/api/googleInteractions.ts`) lowers the prefix only to
   compare its length with the anchor's `coveredSteps`, and
   `withContinuation` lowers the new prefix again to store that count,
   parsing every past call's arguments each time. Responses counts its
   prefix without lowering it (`coveredItemCount`,
   `packages/llm/src/api/openaiResponsesLower.ts`). A Google step count
   must reproduce the lowering's merging rule exactly (a context update and
   a carried tool attachment join the adjacent `user_input` step), and
   `coveredSteps` is stored in every Google continuation, so a count that
   is off by one rejects every stored anchor. Take it as its own change,
   with a check that the counted and lowered lengths agree over the suite's
   histories.

### Runs, child runs and programs

9. **"This run already has a title" is read twice.** `runAgent`
   (`packages/harness/src/agent/runtime/executeAgent.ts`) scans a fresh
   registration's rows for a `run.description` to skip the generated label,
   and `generateSessionDescription`
   (`packages/harness/src/agent/runtime/sessionDescription.ts`) reads the
   run's facts for a title, but only on a resume (`resumed`). One check,
   the facts read for every run, deletes the row scan and the `resumed`
   parameter. It adds one store read to every fresh labelled root, which is
   the decision.
10. **A run offered `program` without `script` is told the programs by two
    app plugins, and by nothing else.** The `theory` and `lean4` plugins
    carry the same `prompt` rule, listing their own programs when `program`
    is offered and `script` is not
    (`packages/texra/src/tools/registry.ts`,
    `packages/texra/src/tools/lean/plugin.ts`). The script tool lists every
    program from its `describe`
    (`packages/harness/src/tools/codemode/ScriptTool.ts`); the program tool
    has none
    (`packages/harness/src/agent/runtime/delegation/ProgramTool.ts`), so an
    installed plugin's programs and the agent's own (`own:<name>`) are
    named to such a run by nobody. Proposed: the program tool renders the
    programs its step can start from its own `describe`, the script tool's
    description stops listing them, and both plugins' `prompt` sections go.
    `describedAtFreeze`
    (`packages/harness/src/agent/runtime/loop/step.ts`) already leaves out
    the script tool by name, so a `describe` on the program tool no longer
    drops `program()` from the script's declared globals. It changes two
    tools' descriptions and drops two prompt sections: a model-facing
    change.
11. **A background child's receipt says a person approved it when nobody
    was asked.** The receipt reads `Approval: user-approved` whenever the
    decision's `childApproval` is `inherit`
    (`packages/harness/src/agent/runtime/delegation/AgentTool.ts`), but
    `requestDelegationProposal`
    (`packages/harness/src/agent/runtime/delegation/proposalFlow.ts`)
    returns `inherit` also for a delegation the policy approves unasked and
    for one a plugin's program starts. Proposed: the decision says who
    answered (a person, the policy, a bypass grant), the receipt reads
    that, and `inherit` keeps meaning only "no grant of its own". It
    changes what the model reads back from a background `agent` call.
12. **The awaited wait's time limit is applied by each caller.**
    `withinTime`
    (`packages/harness/src/agent/runtime/delegation/agentChild.ts`) wraps
    the wait in `AgentTool.ts` and in
    `packages/harness/src/tools/codemode/SelfTool.ts`, though the limit is
    the wait's by its own comment. Proposed: the in-band waits take the
    call's `timeoutMs` and apply it themselves, and `withinTime` and
    `AgentTimedOut` become file-local. `self()` builds its fork seed
    (`forkSeed`) inside the timed effect today, so moving the limit stops
    counting that read against the call's `timeoutMs`: a small timing
    change to decide.
13. **An installed plugin's agent is found by reading every plugin's agent
    files.** `pluginAgent`
    (`packages/harness/src/agent/runtime/delegation/pluginAgents.ts`) reads
    the agents of all loadable plugins (`pluginAgentsOf`) and then looks one
    name up, though the name already says the plugin. Reading only that
    plugin's agents changes the "Available: ..." list in the error a model
    reads and stops logging other plugins' broken files at a launch, so it
    is a wording decision.

### Approvals

14. **A hook's `allow` is denied on a host that cannot prompt.**
    `decideApproval` (`packages/harness/src/agent/runtime/requests.ts`)
    returns the no-prompt denial before it reads a hook's `allow`, so under
    `ask` a `PreToolUse` hook that allowed a call still denies it in a
    headless run, though the function's comment says a hook's `allow`
    answers what is left. Either the comment or the order is wrong. Which
    one is a policy decision, and changing the order changes which calls
    run headless.

### Session storage and reads

15. **The aggregate `kind` column only ever holds `run`.** Every aggregate
    this build writes is a run (`aggregateColumns`,
    `packages/harness/src/controllers/session/rowCodec.ts`), but
    `event_sequence` keeps a `(kind, logical_id)` key so an earlier build's
    plugin aggregate can be found and rejected. Every read and write pays
    for it: `EVENT_COLUMNS` selects it, the codec rejects any other kind,
    and every statement keyed by a run binds `'run'` beside its id
    (`packages/harness/src/controllers/session/rowReader.ts`,
    `databaseLayer.ts`, `projections.ts`). Dropping the column is a DDL
    change, so it needs a `PROJECT_SCHEMA` stamp bump
    (`packages/harness/src/controllers/session/storeSchema.ts`), after
    which every store written on `main` today fails its open, or a new file
    name (`PROJECT_STORE_FORMAT`,
    `packages/harness/src/utils/system/appNamespace.ts`), which leaves
    today's store unread beside the new one. It needs the owner's call on
    whether those stores may be left behind before 1.0 freezes the format.
16. **A damaged `run.start` is read as a made-up one.** `bareStart`
    (`packages/harness/src/controllers/session/rowReader.ts`) answers a
    `run.start` that does not decode with a synthesized row (`identity:
    { kind: 'agent', agent: 'unknown' }`, no parent, no grants) so its run
    still lists, and the run is also marked damaged. The listing then shows
    values no row holds. Proposed: the view lists a run the reader found
    unopenable from the damage record alone
    (`ExistenceReconciliation.unreadable`) and `bareStart` goes. That moves
    the existence of an unreadable run into the view's update
    (`packages/harness/src/shared/session/sessionViewUpdate.ts`), which
    creates a run only from its `run.start`, so it needs a pass over the
    view's run construction and the hosts' run cards first.
17. **`Session.view.read`'s run argument has no production reader of the
    transcript it adds.** Its callers read listing facts or a status notice
    (`packages/harness/src/tools/ExecutionsTool.ts`); the request gate
    reads `actions`
    (`packages/harness/src/controllers/session/SessionRequests.ts`). What
    the argument still decides is whether a damaged history row is met, a
    side effect of the read. A cold read that is the listing alone, with
    the damaged runs found by a scan, would retire the argument and the
    `session.view` RPC's `runIds`
    (`packages/texra/src/controllers/server/service.ts`). Scanning for rows
    that do not decode means decoding every row, so it needs a design
    first.
18. **"The store was moved aside" is said by each host, with an option for
    it.** `LocalSession.storeMovedAside` is read and worded in four places:
    the GUI windows
    (`packages/texra/src/controllers/session/openProjectSession.ts`, a
    warning), the background service
    (`packages/texra/src/controllers/server/serve.ts`, a log line and a
    `requestShowInstruction` notice), the CLI's platform
    (`packages/cli/src/runtime/platform/initPlatform.ts`, stderr) and the
    chat TUI (`packages/cli/src/chat/tui/runChatTui.tsx`, a transcript
    notice), which the platform's `presentsStoreMovedAside` option (set by
    `packages/cli/src/commands/chat.ts` and
    `packages/cli/src/commands/setup.ts`) keeps from printing twice. Every
    local open goes through `openLocalSession`, and a session's notices
    already wait for the next host that presents. Proposed:
    `openLocalSession` emits the notice once, as the service does, and the
    four readers and the option go. It changes what a host shows: a GUI
    window's warning becomes an instruction notice, a headless CLI command
    prints it through its presentation host (an NDJSON record in NDJSON
    mode), and a command that attaches no host never shows it.

### The transcript and tool calls

19. **The transcript restates the timeouts the tools enforce**
    (`TOOL_DEFAULT_TIMEOUTS`,
    `packages/harness/src/shared/transcript/toolRowModel.ts`). A stated
    `card` replaces the transcript's derived sections, so a limit on
    `bash`'s card would drop its sections. Carrying the limit another way
    needs a definition hook, a `tool.intent` field and a row version, which
    is no simpler than the table. Open until a cheaper carrier exists.
20. **Three spellings of a finished script call, and two readings of where
    a call stands.** The delivery and the `executions` tool read a status
    from rows (`statusOf` in
    `packages/harness/src/agent/runtime/scriptRun.ts`, which says
    `completed`); the transcript reads a longer one from cards (`statusOf`
    in `packages/harness/src/shared/transcript/scriptStage.ts`, which says
    `finished`); the stored tally says `ok` (`ScriptTallySchema`,
    `packages/harness/src/shared/schemas/scriptDelivery.ts`) and so does
    the model's text ("6 ok"). The tally is stored and the stage's word is
    keyed in the UI copy, so one spelling is a copy decision.
21. **`TranscriptText` is a one-field wrapper.**
    (`packages/harness/src/shared/transcript/transcriptText.ts`.) It holds
    `full` alone, and every reader writes `.full`. It stays an object
    because the terminal keys its sanitized copies by the text object
    (`SAFE_TEXT_CACHE`,
    `packages/cli/src/chat/tui/render/transcriptRowLines.ts`), which a
    string cannot be in a `WeakMap`. Proposed: rows carry strings, and the
    terminal sanitizes per paint or keys a bounded cache by row id. A
    public `./transcript` change across about forty reads; it needs the
    terminal's paint cost measured first.
22. **A resumed call's card reads final while it runs.** A `tool.start`
    that reopens a card the run's end cut keeps the card's `finalSeqNo`
    (`packages/harness/src/shared/session/transcriptUpdate.ts`), so
    `isFinalRow`
    (`packages/harness/src/shared/transcript/transcriptRow.ts`) answers
    true for an in-progress card and the view's final-rows prefix covers
    it. An append-only scrollback has already printed it as cut and never
    shows the resumed call. Proposed: the reopen drops `finalSeqNo`, and
    the card finishes again on its result. That changes what the terminal
    prints on a resume, so check the scrollback's flush
    (`packages/cli/src/chat/tui/state/transcript.ts`) first.
23. **The run's latest line and a script call's error are read off the
    call's log, beside the row model's own reading.** The latest line calls
    `toolCallTexts(row.log).headerSummary`
    (`packages/harness/src/shared/session/sessionViewUpdate.ts`) on every
    update for each tool row it walks, and the script stage takes
    `toolCallTexts(row.log).errorText`
    (`packages/harness/src/shared/transcript/scriptStage.ts`), where the
    row model already holds `headerPreview` and `errorPreview`
    (`packages/harness/src/shared/transcript/toolRowModel.ts`). The texts
    differ: the header preview leads with a bash call's description and
    cuts a summary where it quotes output, and the error preview leaves out
    a rejection a person gave with feedback. Decide whether the latest line
    should be the header preview and the stage's error the row's; then
    there is one reading of each and the second `toolCallTexts` goes.
24. **`formatFileView`'s `maxLines` is an option for one caller.**
    `packages/harness/src/tools/formatting.ts` caps a view at
    `READ_FILE_MAX_LINES`; `read_file` takes the default, and the
    executions tool's file reads pass `Infinity`
    (`packages/harness/src/tools/ExecutionsTool.ts`), so a generated file
    read through `/executions/{id}/files/{path}` returns every line while
    the same file read with `read_file` is cut. Dropping the option bounds
    the executions reads (a long file then ends with a truncation line and
    pages with `view_range`). Needs the owner's word on whether that read
    should be bounded.
25. **A rejected candidate whose reason is gone.**
    `HARNESS-line-range-one-field-name` in
    `.agents/docs/refuted-candidates.json` keeps `view_range` because the
    memory tool mirrored a provider's memory tool. That tool left with
    file-based memory (#15163), and the entry still cites its file.
    `view_range` survives only on the executions tool, beside `read_file`'s
    `range`. The rename is still a model-facing change, so the entry wants
    a fresh ruling, not a silent edit.

### Plugins, MCP and skills

26. **An installed plugin's server name can break the tool-name grammar.**
    `mcpServersOf`
    (`packages/harness/src/common/plugins/pluginManifest.ts`) names each
    server `plugin_<plugin>_<server>` and validates only the two parts
    against `ServerNameSchema`
    (`packages/harness/src/common/plugins/mcpServers.ts`, at most 32
    characters each). The joined name is checked against nothing, and the
    one parser, `mcpServerOfToolName`
    (`packages/harness/src/shared/tools/toolDisplayName.ts`), misreads two
    of its shapes. A server named `_x` gives `plugin_p__x`, so its tool
    `mcp__plugin_p__x__echo` parses as server `plugin_p`. The joined name
    can reach 72 characters, and `mcpToolName`
    (`packages/harness/src/tools/mcp/mcpServer.ts`) cuts a name past 64 to
    51 characters plus a hash, which for a long server part drops the `__`
    after it, so the tool parses as no MCP tool at all. Either way a plugin
    agent's `mcp__<server>__*` and an exact declaration miss the tool
    (`expandDeclared`,
    `packages/harness/src/agent/runtime/agentToolResolution.ts`), and the
    transcript labels it by its raw name. Proposed: check the joined name
    where it is built and reject, at install and with its reason, a server
    whose joined name contains `__` or leaves no room for a tool name.
    Needs a decision: it rejects plugins that load today.
27. **A native tool's output is not capped before it is stored.** An MCP
    tool's result text goes through `capToolResultText`
    (`packages/harness/src/tools/core/toolResultText.ts`) before it becomes
    the call's result; a native plugin's tool result passes `hostRun`
    (`packages/harness/src/tools/nativePlugins.ts`) unchanged and is stored
    whole, capped only as the model reads it. How a third-party tool's
    output is shaped is then decided per source. Proposed: apply the cap to
    every result in `packages/harness/src/tools/thirdPartyTool.ts` and drop
    it from the MCP path. It changes the stored result of a native tool
    that returns more than 200,000 characters, so it waits for the owner.
28. **`SkillIssueCode`'s `read_error` is a kind only one relabel reads.**
    Discovery marks a failed read of a source's own path `read_error` so
    that it can be relabelled `source_error` when the source is required
    (`packages/harness/src/skills/loadSkills.ts`); no other reader branches
    on it. Passing `required` into the scan would delete the code and the
    relabel, but the issue's `code` is written into the
    `texra skills list --ndjson` records
    (`packages/cli/src/commands/skills.ts`), an output other tools parse.
    Needs the owner's word on that output before the union shrinks.
29. **A step's skill catalog filters non-pinned tool plugins after
    discovery.** The step's catalog
    (`packages/harness/src/skills/runtimeSkills.ts`) reads every tool
    plugin's bundled skills as on and drops those of plugins the step did
    not pin afterwards, while the session-wide read takes a switched-off
    plugin's sources after every source that is on, so its skills never
    take a name. Two tool plugins shipping a bundled skill of the same name
    are the one case where the two disagree: in a step the first plugin's
    copy takes the name even when only the second is pinned, and the step
    lists neither. Reading the step's non-contributors as switched off
    (`DisabledSkills.plugins`) makes the rules one, at the cost of a
    precedence change in that case.

### Model options and llm

30. **Two launch-model choosers with different rules.** `chooseLaunchModel`
    (`packages/texra/src/model/modelOptions.ts`) matches a candidate to a
    row by its exact value and reads a row for every unlisted candidate;
    `selectAvailableDelegationModel`
    (`packages/harness/src/agent/runtime/delegation/delegationAvailability.ts`)
    matches by model reference and reads only the parent's. One owner needs
    a decision on which rule a delegation takes.
31. **`ModelSettings.kimiCodeKey` exists so the option read can seed a key
    status it already read.**
    (`packages/harness/src/model/modelSettings.ts`, read by `decideVerdicts`
    in `packages/harness/src/model/computeModelOptions.ts`.) It sits in the
    credential half of the settings read, which the sweep leaves to the
    owner.
32. **The Anthropic codec narrows the taken image type twice.**
    `takesImageInput` answers, then `Schema.is(ImageMimeTypeSchema)` only
    types the literal for the SDK
    (`packages/llm/src/api/anthropicMessages.ts`). A table typed per
    protocol would be a generic over the table for one caller, so it waits
    for a second reader or a simpler typing.
33. **An image the history holds is not asked about again after a model
    switch** (the media handling in
    `packages/harness/src/agent/runtime/providerMessages.ts`). Replacing a
    part there would no longer match its rows for the recorded request
    check, so it is not a clean fix in that file. The file has changed
    since the item was recorded; confirm the behavior before taking it.
34. **A forced tool choice is accepted or rejected in three places.**
    `forcedToolChoice` answers the harness
    (`packages/llm/src/api/configuration.ts`); Anthropic rejects by its
    controls schema's `'auto'` literal (`packages/llm/src/turn.ts`, with a
    generic "resolves to no supported turn" message); Responses rejects at
    lowering (`packages/llm/src/api/openaiResponsesRequest.ts`, in
    `resolveTurn` and again at each stream) with a message of its own. One
    rejection in `resolveTurn` from the configuration's answer needs the
    configuration passed to it. Decide first whether a stored turn's
    re-lowering should keep its own check.
35. **A missing total is derived on one protocol only.** Anthropic sums
    input and output into `totalTokens`
    (`packages/llm/src/api/anthropicMessages.ts`); Google and Responses
    keep a missing total as `null`
    (`packages/llm/src/api/googleInteractions.ts`,
    `packages/llm/src/api/openaiResponsesCodec.ts`). One rule would change
    what a Zhipu or Google turn's usage decodes to, so it needs a decision.
36. **"A plan route bills nothing" is decided twice.** `routeConfig` zeroes
    a plan route's prices and tiers (`zeroCostAccessOverrides`,
    `packages/llm/src/models/modelRoute.ts`), and `turnCost` returns 0 for
    `billing.plan` before it reads any price
    (`packages/llm/src/models/turnCost.ts`), which the harness passes as
    `usageRoute !== 'api-key'`
    (`packages/harness/src/agent/runtime/run/pricing.ts`). The flag exists
    for one case the zeroed prices miss: an xAI receipt's own cost
    (`costInUsdTicks`), which a Grok subscription's reply may carry.
    Proposed: `turnCost` takes the binding's billing route and reads the
    receipt's cost only on `'api-key'`, or the xAI usage decode drops the
    receipt's cost on a plan route; either deletes the boolean. The flag is
    public API of `@texra-ai/llm` (used by
    `packages/harness/example/01-llm-turn.ts`), so its shape is a surface
    decision.
37. **A plan's quota platform is read beside the route's.** `planRegion`
    (`packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`) reads
    the provider's region toggle to pick the GLM quota host, and llm builds
    that host from `GLM_BASE_URLS[region]`
    (`packages/llm/src/providers/planUsage.ts`). The route decision reads
    the same toggles through `readEndpointFacts`
    (`packages/harness/src/model/modelSettings.ts`, `chinaPlatforms`) and
    picks the platform in `pluginEndpoint`
    (`packages/llm/src/models/modelRoute.ts`). Two readers of the toggle
    and two pickers of the platform, with the same default. Proposed:
    `fetchPlanUsage` takes the route facts' `chinaPlatforms` and picks the
    host through `pluginEndpoint`; `ProviderRegion` (an
    `@texra-ai/llm/node` export whose one reader is `planQuotas.ts`) and
    `planRegion` go. The quota cache is keyed by plan and region; keying it
    by the facts changes when a cached answer is reused, which wants a
    decision on the key.
38. **A session failure rides inside a `ModelError` and is taken out
    again.** A subscription token read that fails inside a request becomes
    llm's `authentication` `ModelError` whose `cause` is the route's
    `RouteUnavailable` (`inRequest`,
    `packages/harness/src/agent/runtime/modelAccess/credentials.ts`), and
    `routeFailureOf`
    (`packages/harness/src/agent/runtime/modelAccess/failureInfo.ts`)
    unwraps it for the run's verdict. The carrier exists because
    `SessionToken.current` must fail with `ModelError`
    (`packages/llm/src/node.ts`). Proposed: `SessionToken` is generic over
    its caller's failure and llm's transport passes a token failure through
    untouched, so the wrap and the unwrap go. It changes a public llm
    contract and the Responses transport's renewal path, which wants its
    own change with a WebSocket and an HTTP run.

### Settings

39. **`ConfigProvider.inspect` serves one reader, which restates a scope
    rule.** `inspect` (`packages/harness/src/shared/config/settings.ts`)
    returns VS Code's inspection shape, `globalValue` and `workspaceValue`.
    Its one production reader, the "prefer my subscription" write
    (`packages/harness/src/model/subscriptionAccess.ts`), reads only
    `workspaceValue` to pick its write target: a project that stores the
    preference keeps it, everyone else writes the user file. That is a rule
    for where a write lands, decided outside the config provider. Proposed:
    the rule becomes the provider's (a write target "wherever the key is
    stored now, else the row's"), and `inspect` and `ConfigInspection`
    leave the port and the schemas entry. The write is subscription code,
    and `ConfigInspection` is exported from `@texra-ai/worldline/schemas`.
40. **A settings-view placement names a snapshot that is never sent.** A
    row's `surfaces.settingsView`
    (`packages/texra/src/shared/settings/settingSurfaces.ts`) names the
    snapshot rebroadcast after a write, but `profile` and `models`
    (`SettingsViewSnapshot`,
    `packages/texra/src/shared/settingsView/settingsViewMessages.ts`) are
    no derived snapshot: no `UPDATE_SETTINGS_SNAPSHOT` carries them, and
    for those rows the value only says "this view may write it". Proposed:
    a placement says whether the view writes the row and, apart from that,
    which derived snapshot carries it. The reader that keys on it is the
    webview's number row
    (`packages/texra/src/ui/settings/components/shared/stateSettingRows.ts`).

### The background service and the hosts

41. **The terminal attaches to a task beside the session, not through
    it.** `watchTask`
    (`packages/texra/src/controllers/server/serviceSession.ts`) builds a
    second remote view over a raw client next to the window's
    `serviceSession` view, and `texra tasks send` and `stop`
    (`packages/cli/src/commands/tasks.ts`) and the chat's `/tasks`
    (`packages/cli/src/chat/tui/state/attachedTask.ts`) send
    `requestOnService` on that raw client. A `Session` for the task's
    project would make them one path; it needs that project's roots in the
    CLI and changes the terminal UI.
42. **Where a project's session lives is decided twice.**
    `packages/texra/src/controllers/session/openProjectSession.ts` says it
    decides this "once for every host", but the CLI's platform decides it
    again (`packages/cli/src/runtime/platform/initPlatform.ts`:
    `serviceProjectState` when linked, `serviceSession` or the local
    open). The CLI holds an already-opened config provider where
    `openProjectRoots` opens its own, which is what keeps them apart.
43. **The project key rides the host snapshot beside the session key.**
    `ProjectDisplaySchema`
    (`packages/texra/src/shared/session/hostSnapshot.ts`) carries `key`,
    the session's storage root, which every envelope already names. No
    progress-view component reads it; the desktop rail does
    (`packages/desktop/src/renderer/main.ts`,
    `packages/desktop/src/renderer/projectRail.ts`) while it holds the key
    from the shell's own state. Main stores the same record again beside
    the roots it is derived from
    (`packages/desktop/src/main/desktopProjects.ts`). Dropping `key` from
    the wire is a webview message change and touches the renderer. Take it
    together with the decision on where a renamed project's name lives,
    which the responsibility audit left open.
44. **A launch request carries file lists it drops.** `host.request`'s
    `launch` sends the whole `LaunchSurfaceSchema`
    (`packages/texra/src/shared/session/hostRequest.ts`), and the launch
    overwrites its input and context files with empty lists
    (`packages/texra/src/controllers/session/surfaceLaunch.ts`): the form
    shows them only while open on a proposal. Narrowing the request is a
    wire change and needs the proposal path read first.
45. **Two spellings of "open a folder and show it" on the desktop.** The
    welcome page's `projects.show`
    (`packages/desktop/src/main/desktopHostRequests.ts`) opens and then
    activates, rewriting the remembered selection even when the project is
    already shown; `createProjectNavigation`'s `open`
    (`packages/desktop/src/main/desktopProjectNavigation.ts`) skips the
    activation then. One verb would do; it changes when the selection
    record is written.
46. **The desktop's focus port tells the service twice on subscribing.**
    Its `gained` stream
    (`packages/desktop/src/main/desktopProjectBindings.ts`) offers once
    when the window is already focused and again from the project state's
    first element. The explicit offer is redundant. Dropping it halves the
    `host.focus` calls at attach, which nothing reads twice, but it is a
    change on the wire.

## Checked and left

### Runs

- **Merging `RunAdmissionClosed` into `RunStopped`**
  (`packages/harness/src/agent/runtime/runRegistry.ts`): a launch and a
  resume treat a stop differently from a closing session, so the merge
  changes behavior.
- **`resumeRun`'s `refusalFor` catch**
  (`packages/harness/src/agent/runtime/resumeRun.ts`): it decides on part
  of the errors, and `catchIf` would compute the reason twice. Narrowing
  `resumeRun`'s and `openResume`'s error types deletes no code either:
  `executeAgent` adds `AgentOpeningError` anyway.
- **The registry's `'open' | 'closing' | 'disposed'`**: the two closed
  states differ only in the rejection's message, but
  `src/test-kernel/agent/runtime/SessionHandle.vitest.ts` pins the
  disposal wording and the close is still two moments.
- **`RunRegistryInit`'s callbacks**: closures over the session's captured
  context and its fiber collections. Handing the registry the context and
  the collections trades the closures for as many fields and rewrites the
  test registry's helpers.
- **`withLaunchKeys` around each of `open`, `run` and `end`**
  (`packages/harness/src/agent/runtime/executeAgent.ts`): moving it into
  the registry's program would also apply a launch's keys to a process
  child's turn, which reads none today.
- **The `released` stop reason**: every `RunStopReason` is read, so none
  is only a message.
- **`ModelCall.retries` and `.debug`**
  (`packages/harness/src/agent/runtime/run/modelCall.ts`): two callers
  that pass different values.
- **The `priceTurnUsage` / `reportUsage` pair**: a turn prices its usage
  before its `response` row and reports it after, so one function would
  move the report ahead of the row; the two also write to different
  places (a stored row, list-price telemetry).
- **`ToolUseOpening`** (`packages/harness/src/agent/runtime/loop/runLoop.ts`)
  has no importer, but it types two exported functions, so the declaration
  build needs it exported.
- **`ConsumeOptions.position`**
  (`packages/harness/src/agent/runtime/FollowUps.ts`): one caller passes
  `false`, but the batch does not carry the point it was read at, so the
  caller is the one that knows.
- **A waiting child that failed returns before the one-shot check**
  (`runLoop.ts`): it looks like the `stopAfterCycle` return below it, but
  on a resumed child it skips writing `waiting` again.
- **`guardedToolCall`'s default hooks and body start**: used only by
  suites; removing them moves the defaults into four suites.
- **A thrown process turn's delivery** (`ProcessTurn.reportError`): each
  driver repeats its family and attributes. Building it in
  `packages/harness/src/agent/runtime/processRun.ts` needs both on the
  launch record, two fields for one member.
- **The approved proposal less its display fields** is destructured in
  both `AgentTool.ts` and
  `packages/harness/src/agent/runtime/delegation/TaskTool.ts`. Returning
  it stripped from `decideDelegation` moves the destructure without
  deleting a decision.
- **The public ports stay `Error`**: `RunRecords` and `Session.listRuns`
  (`packages/harness/src/effect/sessionReads.ts`), the plugin-facing
  `ChildRunsShape` and its `RunInbox`
  (`packages/harness/src/agent/runtime/ToolServices.ts`) and
  `HostPresentation`. Their in-harness implementations fail with tagged
  errors; the declared type is what an outside implementation writes
  against. `LiveRun.drained` answers an `Error` too: it is the run fiber's
  exit cause rendered for a message, not an error channel.
- **`Dispatch.run` and `Dispatch.session`**
  (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`): the
  script door's calls run on a `FiberMap` runtime that does not name
  `AgentRun`, so the record is what carries the run there.

### Tool calls and the transcript

- **`handlerFor`** (`packages/harness/src/tools/ExecutionsTool.ts`): the
  generic keeps an action's handler paired with its input without a cast.
- **The seven `executions` modules**
  (`packages/harness/src/tools/executions/`): one consumer each, but each
  is a route's own handler or the input schema; merging them into the tool
  moves lines without deleting any.
- **The opening `tool.start` for a call that ends before its body**
  (`toolUseDispatch.ts`): the one stored card row the event contract
  allows.
- **`commitResult`'s `card` default**: its two callers differ (a skip
  closes the card an attempt opened; a host function's answer has none).
- **`callCard` returning an array of at most one row**
  (`packages/harness/src/controllers/session/rowReader.ts`): its one
  caller spreads it inside a `flatMap`, so an optional would add a branch
  there and delete none.

### Session reads and composition

- **The process output and the executions summary read the run's rows** to
  show a status line: the status notice says when a history row is
  damaged, which a listing read may not have met.
- **A reused agent call reads the listing twice** (`reuseScope`, then
  `spentBy`, `agentChild.ts`): the second read is what the run has spent
  when the result is handed back; carrying the first would report an
  earlier spend under concurrent siblings.
- **Two cold-read implementations.** The view access takes the head of a
  full input stream
  (`packages/harness/src/shared/session/sessionViewService.ts`), where
  `readSessionView` calls `readReplay` directly. Sharing `readReplay` would
  need the cold read built in the controllers layer, and `shared/` may not
  import it; the gain is two PubSub subscriptions per read.
- **`nounOf` and `deleteAcceptedRun` name a run from the current view**
  while the gate reads the log (`SessionRequests.ts`): reading the name
  from the request's read would change wording for a closed run.
- **`decideApproval`** is exported for
  `packages/harness/test/agent/ApprovalPolicy.vitest.ts` alone: the suite
  tests the policy table through it.
- **`SessionRequestsInit.services` and `.plugins`**: process services and
  the listed table captured at open; a request's caller need not hold
  them, so they cannot come from the caller's context.
- **`ActivationViewSource`**
  (`packages/harness/src/effect/runHandle.ts`) restates a subset of the
  view access; it is public, and the background service builds one from a
  remote view.
- **`sessionOwners.ts` captures `Effect.context<RunServices>()` whole**
  (`packages/harness/src/controllers/session/sessionOwners.ts`) for the
  run forks: a `Context.pick` would drop the references the process
  provided above it (log level, tracer, loggers).
- **The extension registers `Sessions.closeAll` twice** on its activation
  scope (`packages/extension/src/extension.ts`): the first closes the
  project scope after the sessions even when activation failed before the
  second was registered.
- **`openLocalSession` takes `sessions` as a parameter**: the service's
  project lookup runs where no `Sessions` is in context.

### Approvals and settings

- **`answerFor`'s switch over the payload kind beside `operationOf`'s**
  (`requests.ts`): reading "is it an operation" from the resolved
  operation would make a `bash` request opened without its operation ask
  as a question; the switch stays as the stated rule.
- **`requestAnswerer.ts` checks `answerMismatch` before the session does**
  (`packages/harness/src/effect/requestAnswerer.ts`): the first turns a
  handler's unusable answer into a denial, so the session's rejection
  never starts the retries.
- **`ApprovalGrants.limit` as a one-value flag**
  (`packages/harness/src/agent/runtime/runGrants.ts`): renaming it is a
  row-version change for a name.
- **`booleanWithDefault`**
  (`packages/harness/src/shared/state/providerSettings.ts`) beside the
  spelled-out boolean defaults in the app's rows: one spelling either way
  is churn without a deleted element.
- **`ConfigStore.set` declares `Error`** because the JSON store's `set`
  does; naming its failure is the JSON store's change.
- **The approval policy's `invalidValue`** (`ask`) differs from its
  default (`yolo`), so it is not a restated default.
- **`invalidatesModelOptions` on the coding-plan rows and the `'ignored'`
  write result** wait on the CLI's `/config` form, a UI file.
- **`texra init` writes the project file itself** (`writeInitConfig`,
  `packages/cli/src/runtime/platform/initConfig.ts`): writing through
  `Settings.set` would merge into an existing file where `--force`
  replaces it.

### Storage

- **`AgentConfigSchema`'s decoding defaults**
  (`packages/harness/src/shared/schemas/agentConfig.ts`) on the persisted
  `run.config` row: they fill an absent field of a launch input. A stored
  row always carries every field, and a row from before them is below its
  kind's version and rejected before it decodes.
- **`listingKeyOf`'s `usage` key**: the view's key for a run's spend,
  which the listing projector does not take.
- **`PRIOR_COLUMN`** (`projections.ts`) has one entry; the generic prior
  read is three lines and both projectors share the loop that calls it.
- **The trace viewer passes the theory plugin's retired kinds**
  (`THEORY_RETIRED_FACT_KINDS`), since it loads no plugin table; a second
  app plugin that retires a kind adds its list there.

### The script sandbox

- **The realm's failures cross as JSON text.** The bridge states that only
  JSON text crosses the realm boundary, and the realm cannot import a
  schema; the worker decodes what crosses once, with `ThrownFields`
  (`packages/harness/src/agent/codeSandbox/`). Passing two strings would
  save one parse per failure and break the stated rule.
- **The worker's fatal `Deferred`**
  (`packages/harness/src/agent/codeSandbox/worker.ts`): the worker runner
  drops its handler's failure, so the race with a `Deferred` is how a
  malformed host message ends the worker.
- **`cpuBudgetMs` on a sandbox request**: only a suite passes it, to reach
  the budget error without a 30-second loop.
- **The log tail kept by both the worker and the tool**: the worker bounds
  what one step sends across the thread; the tool keeps the tail across
  steps, and a wall-clock timeout ends the script without a last report.

### Plugins and MCP

- **The MCP tool-name build beside its parser.** `mcpToolName` hashes with
  `node:crypto`, and `toolDisplayName.ts` is browser-safe, so the build
  cannot join the parse there.
- **`pluginAgents.ts` tests `MCP_TOOL_PREFIX`, not `mcpServerOfToolName`**:
  the two differ for `mcp__x` with no tool part, which is kept today and
  rejected loudly at launch.
- **A server's revision and its trust digest hash the server twice**
  (`mcpPlugin`, `packages/harness/src/tools/mcp/mcpConfig.ts`;
  `packages/harness/src/common/plugins/pluginDigest.ts`): two identities
  over different fields, and both byte sequences are recorded.
- **`InstalledPluginLoad.envKey` is optional**
  (`packages/harness/src/common/plugins/pluginTrust.ts`): moving the
  server revisions onto the loadable plugin would move `mcpPlugin` into
  `common/` and touch its readers for one branch. The env key read in
  `revisionKey` and `envKeyOf` was declined for the same reason.
- **One wording for a configured and an installed server's failed
  start**: the run's resolution appends "its tools are not offered" to a
  configured server's failure; making them one changes transcript text.
- **`countSkills` against skill discovery's scan**: the layers forbid
  sharing, and one counts while the other loads.
- **The hand merge of withheld reasons**
  (`packages/harness/src/tools/pluginCatalog.ts`,
  `packages/harness/src/agent/runtime/programRun.ts`): each takes a
  different set.
- **Carrying why a plugin is not trusted out of `readNow`**: only the
  load's withheld reason reads it; the other readers branch two ways.
- **One reader for the user's `mcp.json` and a plugin's `.mcp.json`**: the
  plugin file takes the servers bare or under `mcpServers`; the user's
  file requires `mcpServers` (`McpConfigFileSchema`). One schema would
  make the user's file accept a shape it rejects today.
- **The hook handlers' `if` collected in `configuredHooks`**: `hooksOf`
  walks a configuration a second time for them, but over every event and
  matcher group, the ones `configuredHooks` skips included.
- **`readInstalledPluginLoad`'s callers**: the catalog, a program's
  launch, a plugin agent's launch and the skill reads are separate entry
  points.

### Model options and llm

- **`UNAVAILABLE_REASON_BUILDERS`** (`computeModelOptions.ts`): its mapped
  type makes a kind's availability and its wording compile-checked
  together.
- **`modelPickerChanges(fields)`**: two callers, one value each; the
  settings tab following reasoning writes would reload its page on every
  level change.
- **`BindRequest.temperature`**: one caller, but not derivable from
  `textOnly`: a text-only run samples at its model's own temperature.
- **`decideReasoning`** (four callers) and **`acceptSwitch`** (one caller,
  but it holds the switch rule beside the route decision).
- **`isExpensiveModel`, `isFastFirstResponseModel`**: two callers each.
- **`IMAGE_LIMITS`'s identical rows**: the per-protocol table waits for
  each protocol's own numbers.
- **Ending Google's stream at its finish part**: Google reads to EOF and
  fails on data after the completion event; taking until the finish would
  drop that check.
- **The Responses decoder as one tagged union**: the sequence check runs
  before the type today, and each family of events fails with its own
  message; a union would reorder which failure a malformed event reports.
- **The Responses continuation check passes `continuation.origin` as its
  own binding** (`openaiResponsesLower.ts`): passing the binding's origin
  would fingerprint a configuration's deployment object as given, so an
  embedder's extra deployment key would reject its own anchors.
- **The verdict's single-caller helpers**
  (`packages/llm/src/api/verdict.ts`) and **`blockPart`, `deltaPart`,
  `threadRejection`**: named decisions or whole decoding switches;
  inlining them only lengthens their readers.
- **The message-thread map and the upload digest memo**
  (`packages/llm/src/api/anthropicThreads.ts`,
  `packages/llm/src/api/uploadCache.ts`): the map is taken by prefix scan
  and the memo is synchronous; neither is an Effect `Cache`.
- **A whole snapshot assembled through a one-batch stream**
  (`completedSnapshot` in `googleInteractions.ts`, and a Responses
  background submission that finished at once): two callers and about
  zero net lines; it waits for a third reader.
- **`PLAN_ROUTES` in `packages/llm/src/errors.ts`**: moving the plan table
  out of the error module moves its import cycle with it.
- **`MODEL_PROVIDERS` and `ApiKeyProviderIdSchema` restate llm's provider
  ids** on purpose: storage owns the enum, and llm's types are checked
  assignable to it.
- **`isTransientHttpStatus` and llm's `isRetryableStatus`** differ by 409,
  documented as deliberate.
- **`refuseAmbientHeaders`** (`packages/llm/src/api/transport.ts`) reads
  `process.env`: it guards what the provider SDK itself reads.
- **`RESPONSES_ROUTES`**: no column is constant across its rows.
- **`apiKeyEntry` and `routedApiKeyProvider`** answer two questions, each
  with readers.
- **`subscriptionCredential`'s switch per session plan** is the compile
  stop a new session plan needs.

### The background service and the hosts

- **`ServiceLoad.working`** is read by nobody: it changes the load so the
  drain's check runs again when a run stops working. It is a trigger, not
  a fact.
- **Three `'service'` log channels** in
  `packages/texra/src/controllers/server/`: the window table also runs in
  the extension and the desktop processes, so one constant would claim a
  fact the three do not share.
- **The three `RUN_RECORDS` casts**: one procedure per member is built
  over a computed tag, which the RPC builder types `string`.
- **`ensureService`'s `retirement` argument** forks it into a first link
  and a reconnect; each half reads facts the other does not, and
  `src/test-kernel/controllers/ServiceLinkRestart.vitest.ts` pins the
  reconnect path.
- **`texra service restart` asks for the hello twice**
  (`packages/cli/src/commands/service.ts`): carrying the service's info on
  every link would add a field for one reader.
- **The desktop's no-op `runs` verbs**
  (`packages/desktop/src/main/desktopHostRequests.ts`): making the member
  optional trades two no-ops for two fallbacks at the call sites.
- **The plain `Error` throws in `approvalDecisionDelivery`**
  (`packages/texra/src/shared/session/surfaceDecision.ts`): defects in a
  pure function whose surfaces offer neither case.
- **`setupNotices`** on the snapshot source is computed once, from whether
  the host's table has the verb.
- **`DesktopProjectFacts.display`**: three main-process readers use its
  name; removing it now would be undone when the project name moves to
  main's records (open item 43).
- **The attention followers** (the extension's `followAttention`, the
  desktop's `followDesktopAttention`) share `attentionOf` and differ in
  their surfaces.
- **Startup order**: both hosts open the global config, the project roots
  and the session through `openProjectSession.ts`; the scopes they hold
  them in differ by host lifetime, so there is no one sequence to hoist.

### The app's tools and the CLI

- **The host-capability presence checks** in the app's tools re-check a
  member the tool's `hostCapability` already gated: the members are
  optional in their services' shapes, so the checks are what the types
  require.
- **`compileLatex2Pdf`'s `compiler` option** has one caller that names it
  (`packages/texra/src/latex/tikzPictures.ts`): the choice follows from
  what the caller compiles.
- **`texraPlugin` wraps a plugin that `texraPlugins` wraps again**: the
  exported module-level plugins must be frozen where they are defined, and
  freezing twice is a no-op.
- **`getStdoutColumns` / `getStderrColumns`** look like pass-throughs, but
  `process.stdout` and `process.stderr` are banned outside their one file
  (`STREAMS` in `oxlint.config.mts`).
