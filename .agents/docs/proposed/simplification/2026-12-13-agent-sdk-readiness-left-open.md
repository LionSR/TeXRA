# Agent SDK readiness: the 2026-12-13 run (fifteenth), one caught-cause message deduped; model handler and app orchestration swept fresh

Date: 2026-12-13
Status: proposed (one one-owner dedup landed with this note; the structural
theme is again a verified negative, this run on two of the less-mined areas —
the model handler `packages/llm` and the app-side orchestration over the SDK —
read fresh rather than trusted from the prior notes; the remaining in-theme
items stay owner-gated, and three candidates a fresh read raised are declined
here with evidence so a sixteenth run skips them)

Origin: the scheduled review of the codebase for Agent SDK readiness — the agent
core (`agent/runtime` with its `loop/`, `run/`, `modelAccess/`, `delegation/`,
`historyQuery/` subdirs), the model handler (`ModelInvoker`,
`modelAccess/ModelAccess`, `run/modelCall`, `ModelRetryGate`, `helperModel`, and
`packages/llm` beneath it), the logger (`logger/`, `agent/trace/`) and the public
host surface (the `@texra-ai/worldline` entry files, the `LocalSession`/`Sessions`
in `effect/`, and the app-side orchestration in `packages/texra/src/controllers/`
with the two GUI hosts), looking for wrapper layers, pass-through indirection,
redundant interfaces, single-caller helpers that only forward, re-export shims,
dead declarations, dual representations of one fact, and logical units that could
run as independent agents. Read against `main` at `2c47ab7`, continuing the
fourteen prior agent-SDK-readiness notes (2026-11-20 … 2026-12-09), the implemented
audit
([`../../implemented/simplification/2026-11-16-sdk-readiness-audit.md`](../../implemented/simplification/2026-11-16-sdk-readiness-audit.md)),
and the SDK-surface sweep's open list
([2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md)).

## Headline

The structural SDK surface stays well-aligned, for the fifteenth run running.
This run spent its fresh reads on the two areas the fourteen prior notes touched
least — the model handler (`packages/llm/src`: model access, the wire protocols,
OAuth, turn assembly) and the app-side orchestration over the SDK
(`packages/texra/src/controllers/` with the extension and desktop hosts) — rather
than re-reading the harness agent core the prior notes exhausted. Both come back
clean: no dead export, no pass-through module, no re-export shim beyond the two
documented public barrels, and no single-caller pure forwarder in either tree.
The per-plan decision tables (`PLAN_ROUTES`, `PLAN_DECISIONS`, `PLAN_LIMITS`,
`PLAN_QUOTA_SOURCES`) are the documented "one row, the compiler stops at each
decision" design, not duplication; the two host request tables
(`extensionHostRequests.ts`, `desktopHostRequests.ts`) are capability tables over
host-specific mechanism, with the shared order, guards and rejection wording owned
once in `openGuiWindow.ts`.

What this run landed is a single one-owner dedup that needs no owner-signed design
call and adds no public name: the last hand-written copy, in `packages/llm`, of a
fact the package already owns.

## Landed with this note

**The message of a caught cause has one owner in `packages/llm`.**
`toErrorMessage` (`packages/llm/src/errors.ts:227`,
`(error: unknown) => error instanceof Error ? error.message : String(error)`) is
the package's owner of "the human-readable text of an unknown caught value". Four
sites already read it (`oauth/SubscriptionOAuthCoordinator.ts:156`,
`oauth/chatgpt/chatgptProvider.ts:205`, `oauth/loopbackLogin.ts:210`,
`oauth/oauthRequest.ts:104`). `transcribeAudio`'s module-load-failure branch
(`packages/llm/src/node.ts:246`) was the one remaining hand-written copy of the
same ternary, inline in the `ModelError.message` template. It now calls
`toErrorMessage(cause)`, adding `toErrorMessage` to the existing `./errors.js`
import. No behavior change: the ternary and the function are the same expression,
so the rendered message is byte-identical; `transcribeAudio`'s public signature
(`(audioPath, credential) => Effect.Effect<string, ModelError>`) is unchanged, so
no `llm.node` api-report diff. This is the last-holdout kind of the repo's
`check:fact-spread` doctrine — one fact, one representation. **No "Needs your eye"
line: it only moves one inline string-building copy to the owner the other four
sites already read, with no behavior and no surface change.**

## Declined this run (a sixteenth run should not re-chase these)

A fresh independent read of the model handler and the app orchestration raised
three candidates; each is declined on verification, not on the prior notes' word.

1. **Collapsing `IMAGE_LIMITS`'s three protocol rows
   (`packages/llm/src/protocol.ts:71`).** The `anthropic-messages`,
   `openai-responses` and `google-interactions` rows carry byte-identical numbers
   (`maxDimension: 8000`, `manyImageMaxDimension: 2000`), which looks like the
   "a column constant across its rows is a special case written as data" shape the
   owner rule deletes. It is not: the two non-Anthropic rows carry an explicit
   comment — "Carried over from the harness constants, not established for this
   protocol: both numbers are the Anthropic row's" — so the table records three
   independent per-protocol facts that coincide only until each protocol's real
   limit is established, not one fact repeated. The rows are not derivable from one
   another; collapsing them would erase a deliberate per-protocol seam the comments
   document as intended to diverge. Keep the table.

2. **Deduping `toErrorMessage` across packages.** `packages/llm/src/errors.ts:227`
   restates the harness's `@utils/errors/errorMessage` `toErrorMessage` (the
   most-imported name on the harness surface). This is a genuine cross-package copy
   of one fact, but it is blocked by the lint-enforced layer boundary: `packages/llm`
   imports nothing from the harness, and Effect offers no equivalent. Removing it
   would need a shared browser-safe home that respects the layer order — a design
   decision, not a drive-by diff. Left as an accepted duplicate (the four in-package
   adopters and the one landed above all read the llm-local owner).

3. **The two loose-JSON field readers (`api/failureReply.ts:34-61` vs
   `providers/planUsage.ts:160-255`).** Both define `stringField`/`numberField`,
   but with different semantics — strict single-key reads versus multi-alias reads
   with numeric-string coercion. The earlier design-red-flags evidence
   (`.agents/docs/evidence/2026-11-07-design-red-flags-lenses/names.md:31`) already
   marks these as settled; merging them would make one reader's rule stand for the
   other's. Keep both.

## Still open on the SDK-surface list (owner-gated or out of theme)

From [2026-12-03-sdk-surface-left-open.md](2026-12-03-sdk-surface-left-open.md),
unchanged by this run:

- **Item 2 — `JsonStore.open`/`set` fail with a hidden `JsonFileFailed`.**
  Deliberately left: a file-local tagged error the port abstracts, with an explicit
  comment that the class "is not part of the surface". Exporting it from `./node`
  overrides a reasoned design decision — an owner's call.
- **Item 4 — `SubscriptionSessionStatus` restates two fields of
  `SubscriptionSession`, mutable.** A data-shape dedup in `packages/llm` and a
  public llm-surface change; belongs to the data-shapes audit.

## Open this run: owner-gated

- **The welcome-card subscription sign-in is ChatGPT, spread across four sites in
  two layers and both hosts.** The body contract names it provider-specifically
  (`GuiWindowHost.onboarding.signInChatGpt`,
  `packages/texra/src/controllers/session/openGuiWindow.ts:174`); each GUI host
  spells the provider literal `'chatgpt'`
  (`packages/extension/src/progressView/extensionHostRequests.ts:178`,
  `packages/desktop/src/main/desktopHostRequests.ts:70`); and the snapshot producer
  decides whether to show the button off the route string `'chatgpt-subscription'`
  (`packages/texra/src/controllers/session/hostSnapshotSource.ts:377`). "The one-click
  welcome-card sign-in is ChatGPT, not Grok" is one product decision with no single
  owner. A behavior-preserving fix is only medium-clean, not mechanical: the host
  sites use the provider id while the snapshot uses the route, so collapsing to one
  owner means routing provider → route through `SUBSCRIPTION_ROUTES['chatgpt']` and
  deciding whether the body (rather than each host) supplies the provider id to a
  generalized `signInSubscription` verb. That is an owner question, best taken as part
  of a wider subscription-provider consolidation (see
  [2026-11-15-host-rules-and-app-facts-with-two-owners.md](2026-11-15-host-rules-and-app-facts-with-two-owners.md),
  now mostly landed) rather than as this run's drive-by. The old DT-4 bug it grew
  from (a `throw` inside `Effect.suspend` in the former `desktopWindowOnboarding.ts`)
  is already fixed: `desktopHostRequests.ts` refuses through the typed `Rejected`
  channel.
- **Unify the opening message's media onto the stored-by-digest render path**
  (`partsForFile`, `mediaInputParts`, `pdfPageParts`, `MediaInputParts`): verified
  `REAL_NET_GAIN` but couples two behavior changes with no behavior-preserving first
  step. Write-up in
  [2026-11-29-agent-sdk-readiness-left-open.md](2026-11-29-agent-sdk-readiness-left-open.md).
  The one in-scope duplication (the media-capability rule written across
  `run/mediaInput.ts` and `FollowUps.ts`) stays refused:
  `MEDIA-one-capability-classifier` in `.agents/docs/refuted-candidates.json`.

## Subagent boundaries

Unchanged from the fourteen prior runs: a run is already the independent-agent unit
(`executeAgent` / `launchProcessChild`); delegation launches children through
`childLaunch.ts`; a plugin program is a run on a generated script; and the top-level
`task` tool starts an independent top-level run reusing the same run-as-agent unit.
No new split is proposed; a second orchestration layer beside the run loop is the
shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `2c47ab7`. The one landed change keeps the rendered message
  byte-identical (the ternary and `toErrorMessage` are the same expression) and
  `transcribeAudio`'s public signature, so no `llm.node` api-report diff; the added
  import is `toErrorMessage` from the already-imported `./errors.js`.
- Two fresh independent reads — the model handler `packages/llm/src`, and the app
  orchestration `packages/texra/src/controllers/` with the extension and desktop
  hosts — each confirmed no dead export, no pass-through module, no single-caller
  forwarder and no new dual-representation beyond the open lists, with caller counts
  grepped over `packages/*/src`, `packages/*/test` and `src/`.
- `npm run gate` and `npm run test:changed`: results in the PR body.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS Code
  e2e.
