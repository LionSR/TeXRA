# The largest design problems: what the 2026-11-30 evening sweep left open

Date: 2026-11-30
Status: proposed

## The run program's failures

The run program's error channel was `Error`, so every caller above it
declared `Error` too and none could `catchTag` a run failure. Landed: the
opening and the loop fail with `OpeningError` and `LoopError`
(`packages/harness/src/agent/runtime/loop/runLoop.ts`), the program with
`AgentRunError` beside its preparation's error
(`packages/harness/src/agent/runtime/executeAgent.ts`), and `endRun`,
`rootRun`, the resume path, a native child's launch and wait
(`ChildWaitError`), a follow-up send, the off-row model calls and the run
helpers each with the union of what they raise. What stays `Error`, and
what would change it:

1. **One error type for a launch's three steps.** `Launch<A, E, B, C>`
   (`packages/harness/src/agent/runtime/runRegistry.ts`) gives `open`,
   `run` and `end` one `E`, so `RunRegistry.start` is typed to fail with
   the run's and the end's errors although it only ever fails with the
   opening's (or a `LaunchRefusal`): its launcher is answered once the
   opening commits. A process child's turn is the plugin-facing
   `ProcessTurn.run`, declared `Error` because a plugin's turn fails as it
   will, so `launchProcessChild` and `endProcessChild`
   (`packages/harness/src/agent/runtime/processRun.ts`) still read
   `Error` through that one `E`. Splitting it (an opening error and a run
   error) needs the registry's `leave` to answer the launcher from the
   opening's own cause rather than the fiber's exit, which it reads now so
   that a failed launch finds its id already free; carrying that cause
   from `program` to `leave` without a cast, and keeping a defect before
   the opening a defect, is a change to the registry's launch protocol, so
   it is its own change.
   Landed 2026-12-07: `Launch<A, O, B, E>`, with `leave` reading the
   opening's cause from `program`; a process child's launch fails with
   its registration's errors.
2. **The public ports stay `Error`.** `RunRecords` and `Session.listRuns`
   (`packages/harness/src/effect/sessionReads.ts`, `sessions.ts`), which a
   background service's session also implements; the plugin-facing
   `ChildRunsShape` and the `RunInbox` it hands out
   (`packages/harness/src/agent/runtime/ToolServices.ts`,
   `packages/harness/src/agent/followUp/ToolUseFollowUp.ts`);
   and `HostPresentation`, which hosts implement (`OtherProjects`, a host
   port, was deleted with the `task` tool's `project` field). Their in-harness implementations now fail with tagged
   errors, but the declared type is what an outside implementation or a
   plugin writes against.
3. **`LiveRun.drained` answers an `Error`.** It is the run fiber's exit
   cause rendered (`ensureError(exit.cause)`), defects included, from a
   registry that holds fibers of every launch's type; it is a value a
   caller reads into a message, not an error channel.

## The app's tools and LaTeX

Origin: the part over `packages/texra/src/tools/`, `packages/texra/src/latex/`
and the tool contract they implement, on `main` at `101901c67c`. It landed:
latexdiff writes the file its caller names, so the approval preview builds
the diff's name once and `latex/latexdiff/diffFileNameManager.ts` is gone;
the arXiv id reader is a file-local function of `arxivProcessor.ts`;
`ask_user_question` no longer decodes its decided answers a second time and
`inline_comment` no longer catches a path failure to pass it through
unchanged; the Lean language-server tools map only their typed failures, so
a defect reaches `defineTool`'s crash log; `probe_environment` checks its
`tool` name in its input schema.

Open, in the order worth taking:

1. **A run offered `program` without `script` is told the programs by two
   app plugins, and of no other.** The `theory` and `lean4` plugins each
   carry the same `prompt` rule, listing their own programs when
   `program` is offered and `script` is not
   (`packages/texra/src/tools/registry.ts:245`,
   `packages/texra/src/tools/lean/plugin.ts:46`). The script tool lists
   every program through its `describe`
   (`packages/harness/src/tools/codemode/ScriptTool.ts:352`); the program
   tool has no `describe`
   (`packages/harness/src/agent/runtime/delegation/ProgramTool.ts:52`), so
   an installed plugin's programs and the agent's own (`own:<name>`) are
   named to such a run by nobody. Proposed: the program tool lists the
   programs its step can start from its own `describe`, as the script tool
   does, and both plugins' `prompt` sections go. It changes the program
   tool's description and drops two prompt sections, so it is a
   model-facing change in `agent/runtime/`, which this part stayed out of.
2. **Lean's diagnostic severity is cast, and the formatter compensates.**
   The server's `severity` decodes as any finite number
   (`packages/texra/src/tools/lean/direct/leanServer.ts:70`) and
   `lspSeverityToVsCode` (`:625`) casts the shifted value to `0 | 1 | 2 | 3`
   without a clamp, so the shared formatter keeps guards for a severity its
   type says cannot occur (`packages/texra/src/tools/diagnosticFormatting.ts:86`,
   `:116`, `:137`): an out-of-range value is counted nowhere, labelled
   `unknown`, and dropped from the grouped sections. Proposed: decode the
   severity at the boundary as the LSP's `1 | 2 | 3 | 4` (absent meaning
   error, as now) and delete the three guards and the comment that
   describes them. A server sending another value then fails the
   notification's decode instead of rendering an `unknown` row, which is
   the behavior change to decide.
   Landed 2026-12-06: the severity decodes as the LSP's 1 to 4, the cast
   and the three guards are gone, and the counts are indexed by severity.
3. **Two renderings of one file's diagnostics for the model.** `diagnostics`
   prints `  <line>: [<severity>] <message>` under a counts header
   (`formatMessageList`, `diagnosticFormatting.ts:110`, read at
   `packages/texra/src/tools/DiagnosticsTool.ts:120`); `lean_diagnostics`
   prints markdown sections by severity (`formatGroupedSections`, `:130`,
   read at `packages/texra/src/tools/lean/LspTools.ts:270` and `:283`).
   Each renderer has one caller. Proposed: one rendering for both, and the
   other function goes; which one is a wording decision, since it changes
   what the model reads back from one of the tools.
4. **`lean_diagnostics`, `lean_file` and `lean_inspect` answer ordinary
   failures as `errorResult` values** (`LspTools.ts:239`, `:243`, `:328`,
   `:399`, `:447`), which `packages/harness/src/tools/core/result.ts`
   reserves for a call that must keep running after a partial error
   (Loogle's per-query results are that case). Failing with a `ToolError`
   carrying the same summary gives the same result but for the message's
   trim, and lets the tool's failure mapping own every failure. Proposed
   with item 3, since both change the Lean tools' error paths.
   Landed 2026-12-12 with item 3: the four Lean tools fail with a
   `ToolError` carrying their summary, the pool's one `LeanFailed` replaces
   its four error tags, and `diagnostics` and `lean_diagnostics` both print
   `formatMessageList` under a counts header; `formatGroupedSections` is
   gone.
5. **`update_config`'s allowlist restates four rows' stored keys.**
   `UPDATABLE_KEY_LIST` (`packages/texra/src/tools/setup/ConfigTools.ts:34`)
   spells `texra.bib.defaultPath` and three more, and `catalogEntry`
   (`:43`) looks each up at call time and throws an untagged `Error` when
   the list and the catalog disagree. The rows are values
   (`BIB_DEFAULT_PATH_SETTING`, `SOX_PATH_SETTING`,
   `TIKZ_INPUT_DIRECTORY_SETTING`, `MAX_IMAGE_DIMENSION_SETTING`), and
   `Settings.set` already resolves a row against the call's catalog.
   Proposed: the allowlist is the four rows, the input's literals are
   derived from them and the catalog's namespace, and the lookup and its
   throw go. The input's enum is model-facing, so the derived literals must
   come out in the same order and spelling.
   Landed 2026-12-01: the allowlist is the four rows, keyed by the
   catalog's namespace and each row's key, in the same order and spelling;
   `UPDATABLE_KEY_LIST`, `catalogEntry` and its untagged throw are gone.
6. **The Claude Code CLI plugin keeps its old id for stored toggles.**
   `id: 'claude-agent'`
   (`packages/texra/src/tools/agentCli/claudeAgentPlugin.ts:50`) is kept,
   its comment says, for persisted disabled-tool preferences, a
   compatibility 1.0 does not owe. Renaming it to the tool's name changes
   the stored plugin toggles' key and the Tools dashboard's id, so it is a
   format change for the owner.
   Landed 2026-12-12: the plugin id and the delivery family are both
   `claude-code`, the tool's name in kebab spelling; the agent-CLI provider
   derives its family from its name and declares none. A stored
   disabled-tool list that names `claude-agent` no longer switches the
   plugin off.

Checked and left:

- **The seven host-capability presence checks** (`open_pdf`, both
  `diagnostics` commands, `inline_comment`, `invoke_command`,
  `send_to_terminal`, `install_vscode_extension`) re-check a member the
  tool's `hostCapability` already gated. The members are optional in their
  services' shapes, and a plugin's process layer cannot provide a service
  only on the hosts that have it, so the checks are what the types require;
  the two editor ones also cover a window detaching mid-step.
- **`compileLatex2Pdf`'s `compiler` option** has one caller that names it
  (`tikzPictures.ts`, `pdflatex` for a standalone picture). The choice
  follows from what the caller compiles, not from a fact the compiler
  holds, so it stays the caller's.
- **`texraPlugin`** wraps a plugin that `texraPlugins` wraps again; the
  module-level plugins it freezes are exported, so they must be frozen
  where they are defined, and freezing twice is a no-op.
- **The agent CLI modules** (`codexShared.ts`, `claudeAgentShared.ts`,
  `agentWorkspaceOptions.ts`) each serve one tool, but each has its own
  suite over a pure contract; folding them would trade a module for a test
  seam.
- **`texfmt.ts`** has one caller, `formatter/texFormatter.ts`, which open
  #15333 changes; fold it after that PR lands.

## llm outside the protocol codecs

The part over `packages/llm/src` outside the per-protocol codecs (provider
and route tables, credentials, sign-in, plan quotas, cost) and the harness's
model access over them. It made five changes. Two land with this note: a
run's route type has one owner and the route decision is a union, so the
binding's impossible validation branch is gone; and the custom-endpoint rows
are built from llm's backends instead of a hand list held by a check. Three
touch sign-in and subscription accounts and are in #15335, left for the
owner: the subscription accounts'
programs fail with the tagged errors they raise, not `Error` (so the harness
reads a session's `needsReauth` by its tag and the app catches the loopback
failure by its tag); a device-code sign-in's grant failure is the
coordinator's `SubscriptionOAuthError` like every other sign-in failure;
and a coding plan's `exclusiveCredential` is read from the provider
manifest.

### 1. "A plan route bills nothing" is decided twice

`routeConfig` zeroes a plan route's prices and tiers
(`zeroCostAccessOverrides`, `packages/llm/src/models/modelRoute.ts:254`,
applied at `:424`), and `turnCost` returns 0 for `billing.plan` before it
reads any price (`packages/llm/src/models/turnCost.ts:135`), which the
harness passes as `usageRoute !== 'api-key'`
(`packages/harness/src/agent/runtime/run/pricing.ts:45`). The flag exists
for one case the zeroed prices miss: an xAI receipt's own cost
(`costInUsdTicks`), which a Grok subscription's reply may carry.

Proposed: `turnCost` takes the binding's `BillingRoute` it already has and
reads the receipt's cost only on `'api-key'`, or the xAI usage decode drops
`costInUsdTicks` on a plan route; either deletes the boolean. Held back: the
flag is public API of `@texra-ai/llm` (`turnCost`'s third parameter, used by
`packages/harness/example/01-llm-turn.ts`), so its shape is a surface
decision.

### 2. A plan's quota platform is read beside the route's

`planRegion` (`packages/harness/src/agent/runtime/modelAccess/planQuotas.ts:86`)
reads the provider's region toggle (`providerRegionSetting`, `:90`) to pick
the GLM quota host, and llm builds that host from `GLM_BASE_URLS[region]`
(`packages/llm/src/providers/planUsage.ts:98`). The route decision reads the
same toggles through `readEndpointFacts`
(`packages/harness/src/model/modelSettings.ts:106`, `chinaPlatforms` at
`:123`) and picks the platform in `pluginEndpoint`
(`packages/llm/src/models/modelRoute.ts:275`). Two readers of the toggle and
two pickers of the platform, with the same default (international).

Proposed: `fetchPlanUsage` takes `Pick<RouteFacts, 'chinaPlatforms'>` and
picks the host through `pluginEndpoint`; `ProviderRegion` (an
`@texra-ai/llm/node` export whose one reader is `planQuotas.ts`) and
`planRegion` go. Held back: the quota cache is keyed by plan and region
(`EndpointKey`); keying it by the facts changes when a cached answer is
reused, which wants a decision on the key.

### 3. A sign-in through the app's provider still declares `Error`

`SubscriptionProvider.signIn`
(`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts:162`)
declares `Error`, though its failures are now all nameable (the account's
`SubscriptionFailure`, `LoopbackSignInFailed`, the app's
`SubscriptionSignInFailed`). `setPreferSubscription` (`:200`) declares
`ConfigWriteFailed | Error` because `Settings.set` does
(`packages/harness/src/shared/config/settings.ts:353`, restated at
`packages/harness/src/model/subscriptionAccess.ts:50`): its slot write
(`writeSlot`, `settings.ts:249`) fails with the config store's
`ConfigWriteFailed` or a state store's own tagged failure, widened to
`Error` there.

Proposed: `writeSlot`, `set` and `reset` declare the two store failures by
name and the restatements follow; then `signIn` names its union. Held back:
`Settings` is outside this charter and its writers span every host.

### 4. A session failure rides inside a `ModelError` and is taken out again

A subscription token read that fails inside a request becomes llm's
`authentication` `ModelError` whose `cause` is the route's
`RouteUnavailable` (`inRequest`,
`packages/harness/src/agent/runtime/modelAccess/credentials.ts:71`), and
`routeFailureOf` (`packages/harness/src/agent/runtime/modelAccess/failureInfo.ts:23`)
unwraps it again for the run's verdict. The carrier exists because
`SessionToken.current` must fail with `ModelError`
(`packages/llm/src/node.ts:43`).

Proposed: `SessionToken` is generic over its caller's failure, and llm's
transport passes a token failure through untouched; the wrap and the unwrap
go. Held back: it changes a public llm contract and the Responses transport's
renewal path, which wants its own change with a WebSocket and HTTP run.

### 5. `DEFAULT_EFFORT` is a public export nobody outside llm reads

`packages/llm/src/index.ts:158` exports it; no package, suite or example
imports it. Dropping it is a public-surface change of a published 0.x
package, so it is recorded rather than done.

### Checked and left

- `PLAN_ROUTES` in `packages/llm/src/errors.ts`: moving the plan table out
  of the error module moves its import cycle with it, as
  `.agents/docs/proposed/architecture/2026-11-19-a-subscription-plan-is-one-row.md`
  found.
- `MODEL_PROVIDERS` and the stored `ApiKeyProviderIdSchema` restate llm's
  provider ids on purpose: storage owns the enum, and llm's types are checked
  assignable to it.
- `isTransientHttpStatus` (`packages/harness/src/tools/timeouts.ts`) and
  llm's `isRetryableStatus` differ by 409, documented as deliberate.
- `refuseAmbientHeaders` (`packages/llm/src/api/transport.ts`) reads
  `process.env`, not the ambient `ConfigProvider`: it guards what the
  provider SDK itself reads, which is the process environment.
- `RESPONSES_ROUTES` (`packages/llm/src/api/responsesConfiguration.ts`): no
  column is constant across its rows.
- `apiKeyEntry` and `routedApiKeyProvider`
  (`packages/llm/src/providers/apiProviders.ts`) answer two questions (any
  API-key entry, and one that can route a model), each with readers.
- `subscriptionCredential`'s switch per session plan
  (`packages/harness/src/agent/runtime/modelAccess/credentials.ts`) is the
  compile stop a new session plan needs.
