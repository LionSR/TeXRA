# Agent SDK readiness of the harness: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled review of the harness for Agent SDK readiness. It reads
the agent core (`packages/harness/src/agent/runtime/` with its `loop/`, `run/`,
`modelAccess/` and `delegation/` directories), the model handler, the logger
and trace, and the public entry files, looking for wrapper layers, helpers
that only forward, re-export shims, dead declarations and one fact written
twice. It ran fifteen times between 2026-11-20 and 2026-12-15 and found the
structure sound each time; what is left needs a decision. This note replaces
the daily notes of those runs, whose text is in git history. The open items of
the 2026-12-03 public-signature sweep (`JsonStore`'s hidden failure, the
subscription account status) are kept in that sweep's own note and not
repeated here.

## Open

Every item waits on an owner decision; none has a behavior-preserving first
step a scheduled run could land.

### Media

1. **The opening message reads its media on its own path.** A follow-up and a
   tool result store what they attach once (`attachedMedia`) and render it
   per binding when a turn is built (`storedMediaParts`), both in
   `packages/harness/src/agent/runtime/run/mediaInput.ts`. The opening in
   `packages/harness/src/agent/runtime/loop/runLoop.ts` instead calls
   `mediaInputParts`, which runs `partsForFile` per file and returns
   `MediaInputParts`. Routing the opening through `attachedMedia` and
   `storedMediaParts` deletes `mediaInputParts`, `partsForFile` and
   `MediaInputParts`, and leaves `pdfPageParts` with one caller
   (`storedPdfPages`) to merge into: about three elements and 40 lines. There
   is no storage risk: the opening's bytes are already stored by digest,
   because the row append in `packages/harness/src/agent/runtime/loop/rows.ts`
   passes its content through `addressedMessages`, and `forkRun` replays it
   the same way. Two behavior changes come with it and cannot be separated
   from the deletion:
   - Image size. `mediaInputParts` sizes images to the bound model's protocol
     limit (`IMAGE_LIMITS[protocol].maxDimension`); `attachedMedia` sizes to
     the smallest limit of all protocols, because stored bytes may reach any
     later binding. The per-path sizing was a deliberate decision. The
     opening is already replayable to other bindings through `forkRun`, so
     the change is arguably a correctness fix, but it is the owner's call.
   - Row shape. The opening stores media as `StoredInputPart`s in the row's
     `content`, classified for the model bound at the opening; a follow-up
     stores `StoredMedia` on the row and renders it for the model bound at
     send time. Moving the opening onto the follow-up's shape is a stored-row
     change and wants a deliberate read of the row schema.

   Land it as its own commit with the image-size change under "Needs your
   eye". A shared classifier for the media-capability rule is a different
   candidate and stays refused (`MEDIA-one-capability-classifier` in
   `.agents/docs/refuted-candidates.json`).

2. **`IMAGE_LIMITS` has three identical rows.** In
   `packages/llm/src/protocol.ts` every protocol's row is
   `{ maxDimension: 8000, manyImageMaxDimension: 2000 }`, and the comments on
   the OpenAI Responses and Google Interactions rows say the numbers are the
   Anthropic row's, not established for those protocols. `attachedMedia`
   takes `Math.min` over the rows to guard a difference that cannot occur
   today. Two ways out, and the owner picks: replace the two placeholder rows
   with each provider's documented limits, from a source the repo can cite
   (GPT and Gemini image sizing then changes there and nowhere else), or
   collapse the table to one constant (about 26 lines and one element fewer).
   The collapse reverses #15122, whose point is that a new protocol does not
   compile without a row.

### Model handler

3. **Every turn on a background-capable route goes out as background work, a
   tool-use turn included.** The bind passes `background: request.textOnly`
   (`packages/harness/src/agent/runtime/modelAccess/binding.ts`), but in
   `packages/llm` that option only gives up the persistent WebSocket
   (`packages/llm/src/api/configuration.ts`); whether a turn is sent as
   background work follows from `backgroundCapable` alone, which holds for a
   GPT-family Responses route and for Google with server-side state. The
   question, first raised by the layer audit: should a tool-use turn stream
   in the foreground? If so, the change is in `packages/llm` (a model offers
   background work only when the bind asked for it and the route can carry
   it). It changes what is sent to OpenAI and Google, so it needs a live run
   with a key before it lands.
4. **A call's usage is priced and reported in two steps.** `priceTurnUsage`
   and `reportUsage` (`packages/harness/src/agent/runtime/run/pricing.ts`)
   are called back to back in
   `packages/harness/src/agent/runtime/run/modelCall.ts`. In
   `packages/harness/src/agent/runtime/ModelInvoker.ts` the priced usage is
   written on the durable `response` row between the two calls, and the
   failure path reports without pricing. One merged function would move the
   usage-log write ahead of the durable append on the turn path.
   `reportUsage` cannot fail and does not wait, so the reorder is almost
   certainly unobservable, but it changes the crash window of accounting.
   Blocked on the owner accepting report-before-append; without that, both
   exports stay and nothing is deleted.

### Approvals and the public tool surface

5. **`ApprovalPolicyLimit` is a one-member enum.** Since #15253 removed the
   Block policy, `ApprovalPolicyLimitSchema`
   (`packages/harness/src/shared/approvalBypassKind.ts`) is
   `Schema.Literal('ask')`, `ApprovalGrants.limit` is that or absent, and the
   `policy.set` command's `limit` field
   (`packages/harness/src/shared/session/runtimeRequest.ts`) is the same
   literal, sent by one issuer (`packages/cli/src/chat/tui/runChatTui.tsx`).
   Readers ask only present or absent. It is not a free collapse to a
   boolean: `runPolicy` (`packages/harness/src/agent/runtime/runGrants.ts`)
   returns `limit ?? project`, so the limit doubles as the resulting policy
   value, and the type means "the policy a launch may narrow a run to". A
   boolean gives up narrowing to any policy other than Ask, should one below
   it return. Decide: keep the subset-of-policy type, or collapse. The
   collapse is a format change (the `approval.policy` row version in
   `packages/harness/src/shared/schemas/rowVersions.ts`, now 2, and the
   `policy.set` command across the harness, the CLI and the app; about five
   files), which is the reason to decide before the 1.0 format freeze.
6. **`ToolPolicy` wraps one field.** The interface
   (`packages/harness/src/agent/runtime/run/AgentRun.ts`) is
   `{ stopAfterCycle? }`, read as `run.toolPolicy.stopAfterCycle` at a handful
   of sites. Its doc comment presents the wrapper as headroom for an SDK
   embedder, so whether the named concept stays is the owner's call. It is on
   the public `./plugins` surface
   (`packages/harness/src/tools/pluginSurface.ts`) and on `ToolContext`, and
   about two dozen files construct it, most of them tests, so the saving in
   the sources is largely cancelled by fixture edits. Flattening it is a
   pre-1.0 surface change (the API reports regenerate) plus that sweep.

## Checked and left

Indirection that earns its place:

- **`ModelAccess.inProject`'s six `Effect.provideService` calls**
  (`packages/harness/src/agent/runtime/modelAccess/ModelAccess.ts`): the one
  such chain in the harness, but two of the six are `Context.Reference`s, and
  `Context.pick` over a context that never set one drops it. Roughly
  line-neutral, and no symbol goes.
- **Inlining `loadAgentsMd`** (`packages/harness/src/agent/prompt/agentsMd.ts`)
  into `PromptBuilder`: one caller, but a self-contained module (two roots,
  the merge, the error) whose concern is not prompt assembly. Take it only
  inside a wider prompt-module consolidation.
- **Inlining `NOTICE_OF`**
  (`packages/texra/src/controllers/server/hostWindows.ts`): the table is typed
  `PresentationEventHandlers`, so leaving out a key is a compile error;
  inlining needs a cast that discards that.
- **Inlining the debug saver** (`saveModelIOIfEnabled`,
  `packages/harness/src/agent/debug/debugMessageSaver.ts`) into
  `ModelInvoker`: deletes a file by adding filesystem and config concerns to
  the largest module in the area.
- **Inlining `logContextManagementEvent`**
  (`packages/harness/src/agent/trace/traceLogs.ts`): one caller, but the
  function carries the documented rule that its text and data come from token
  counts only, never provider or tool text.
- **Inlining `routeCredential`**
  (`packages/harness/src/agent/runtime/modelAccess/credentials.ts`): it would
  move the route-kind dispatch out of the module that owns which credential a
  route bills.
- **`acceptSwitch`**
  (`packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`) as a
  second owner of the bind decision: it only sequences `decideRoute` and
  `decideReasoning`, which are the owners.
- **The `readCause` re-raise switches** (twice in `ModelInvoker.ts`, once in
  `packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`): the branches
  differ per site; `readCause` already owns the classification.
- **A shared constant for the `has no direct API-key provider` message**
  (`binding.ts`, `credentials.ts`): a six-word sentence raised where each
  condition is owned.
- **One reader for loose provider JSON**
  (`packages/llm/src/api/failureReply.ts`,
  `packages/llm/src/providers/planUsage.ts`): they coerce differently on
  purpose (`failureReply` must not read `'429'` as a number); sharing needs
  an option per caller.
- **`PLAN_LIMITS` as data** (`packages/llm/src/api/verdict.ts`): the GLM
  entry computes a reset time the others lack, so a data shape brings a GLM
  branch back.
- **A family owner for `FAMILY_OF`**
  (`packages/harness/src/agent/runtime/leftoverChildren.ts`): only that site
  holds a run identity; the other delivery sites decide family from other
  facts, so a shared helper is an exported function with one caller.
- **Merging `deleted` and `kept` in `deleteStorageInventory`'s result**
  (`packages/harness/src/controllers/session/projectDatabase.ts`): the
  caller's `outcome` narrowing stops working (TS2339 on `message`).
- **A second orchestration layer, or units split into independent agents.** A
  run is already the independent-agent unit (`executeAgent`, a child launched
  through `packages/harness/src/agent/runtime/delegation/childLaunch.ts`, a
  program, the `task` tool); no new split is proposed.

Exports that must stay:

- **`ToolUseOpening` and `OpeningError`**
  (`packages/harness/src/agent/runtime/loop/runLoop.ts`): referenced by text
  only inside that file, but the exported `openToolUse` names them and they
  reach the exported `executeAgent` through its opening's inferred type.
  Unexporting either fails the harness declaration build with TS4023. An
  export read only in its own file is safe to drop; one named by an exported
  declaration in another module is not.
- **`decideApproval`, `ResumeRunOptions`, `entryChannel`, `entryMessage`**
  and the other exports whose one outside reader is a test (about twenty):
  a test is a consumer, and rewriting it to drop an export spends the test
  budget for nothing.
- **`DatabaseAggregateClosed` on `./schemas`**: no public signature names it,
  but `docs/api/durable-protocol.md` documents it as a failure mode.
- **`BillingRoute`, `ChatgptSession`, `XaiSession`** (`packages/llm/src/node.ts`,
  `packages/llm/src/index.ts`): each appears in the API report only on its
  own line, because the report prints the structure where the emitted
  declarations name the alias. Removing the re-exports fails
  `packages/harness/scripts/forgotten-exports.mjs`. Check a candidate llm
  name with that script, not the report.
- **`BACKEND_PROTOCOLS` on `@texra-ai/llm`**: live;
  `packages/harness/src/shared/state/providerSettings.ts` imports it.
- **Entry names with no importer outside their package** (about 130): each is
  named by another exported signature or is a documented contract for
  external authors. Trimming the entries further is the public-surface design
  work, not a mechanical delete.
- **`packageCommandContributions`, `packageCommandPalette`,
  `commandKeybindings`** (`packages/extension/src/commandManifest.ts`): no
  TypeScript importer, but `scripts/sync-package-contributes.mjs` reads them.

Vocabularies and one-member literals:

- **`runBypasses` spells its three keys by hand**
  (`packages/harness/src/shared/approvalBypassKind.ts`): its return type
  `Record<ApprovalBypassKind, boolean>` already makes a new kind a compile
  error there; iterating the owner needs a cast.
- **The Stop hook's `outcome: string`**
  (`packages/harness/src/agent/runtime/loop/hooks.ts`): loosened on purpose
  at the hook boundary, not a re-spelling of `RUN_OUTCOME`.
- **`ToolCommand.cwd?: 'unknown'` and `grant?: 'bash'`**
  (`packages/harness/src/tools/core/ToolTypes.ts`): each is two states, a
  literal or absent, and the literal says what the state means; neither is a
  column that is constant across its rows.
- **`describedString` for every tool's path field**: `ReadTool`, `EditTool`,
  `WriteTool` and the rest describe different parameters and do not want the
  trim and non-empty decode; `PathFieldSchema`
  (`packages/harness/src/tools/executions/toolInput.ts`) is the `/executions`
  virtual path, a different fact.
