# Data shapes the 2026-12-15 audit verified and did not land

Date: 2026-12-15
Status: proposed
Origin: the 2026-12-15 scheduled data-structure audit, read on `main` at
`a066842`. Its PR lists what landed. Three read-only scans covered the
harness and llm, the app, and the four hosts, each aimed at the code the
last three days changed: the own-key retry, the stored approval requests,
the `hook.outcome` row and the unreadable-row refusals went, and several
accounts per subscription arrived. They returned twenty-six candidates, of
which nine landed, two more are in the same morning's consolidation PR
(#15551: the usage windows copied field by field, and the account copy no
row reads), and the rest are below, each checked against its producers and
readers.

## 1. A tool call's `attempt` is always 1

`tool.intent` and `tool.result` carry an `attempt`
(`packages/harness/src/shared/schemas/runHistoryEvent.ts`) that every
producer writes as 1, with ordering checks, a `tool_calls.attempt` column
and a `TranscriptRow.attempt` behind it.

Not taken here: the open storage PR (#15548, "no record copies another")
already deletes it. Check after that PR merges that nothing of it is left.

Checked 2026-12-16: #15548 merged and left nothing of it; the `attempt`
left in the run history is the model invocation's (`InvocationRef`).

## 2. `RunParent.call.callId` has five producers and no reader in the product

`packages/harness/src/shared/schemas/sessionEvent.ts`: `childOf`
(`packages/harness/src/shared/session/runFacts.ts`) writes the launching
call's id on every child's `run.start`; the product reads the edge's
`awaited` and `card` alone since `owningCall` went.
`packages/harness/src/agent/runtime/ToolServices.ts` reads `ToolContext`
only to supply it.

Held back: the crash conformance oracle
(`src/test-kernel/support/crashConformance.ts`, `callOf`) reads it to check
that a resume starts no second child for one call, and both open PRs
(#15548, #15549) rewrite that file. `card` names the same call and never
repeats, so the oracle can key on it; about ten lines, once those PRs land.

## 3. `AcceptedOperation` restates the `accepted` row under other names

`packages/harness/src/shared/session/inFlight.ts`: the `accepted` handler
in `packages/harness/src/shared/session/turnRowHandlers.ts` rebuilds the
row's payload field by field, renaming `invocation` to `ref` and grouping
`request`, `origin` and `unchained` as `sent`; the three readers in
`packages/harness/src/agent/runtime/ModelInvoker.ts` unpack it again. The
run state could hold the payload as written. About twenty lines.

Held back: #15548 edits both files; take it after that PR merges.

Landed 2026-12-16: `AcceptedOperation` is the `accepted` payload as
written; the handler stores it, and `ModelInvoker` reads `invocation` and
hands the payload itself as the `SentRequest` and the operation to observe.

## 4. `CallStatus.finished.at` has no reader

`packages/harness/src/shared/session/inFlight.ts`, written once in
`turnRowHandlers.ts`. Three lines; held back for the same overlap.

Landed 2026-12-16: the field and its write are gone.

## 5. `PlanUsage.account` puts two collections in one list

`packages/texra/src/shared/model/subscriptionUsage.ts`: the usage page is
one `PlanUsage[]` that holds a plan's meter and, since the accounts change,
each signed-in account's meter marked by an optional `account`. The status
bar, the CLI and the desktop shell decode the field and never read it; each
Settings account row finds its meter by route, `'account' in usage` and a
key match
(`packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`),
and `SubscriptionUsageRow.ts` hides the plan heading when it is set.

Proposed: the account meters keyed by provider and account key beside the
plan meters, or each account's usage on its `SubscriptionAuthStatus`
account. Needs a decision on which, and it changes the settings-view wire
shape; about twenty lines.

## 6. The Codex rate-limit reader builds llm's window by hand

`packages/harness/src/agent/runtime/modelAccess/planQuotas.ts` (`askCodex`)
maps `primary` and `secondary` into `PlanUsageWindow`, restating the clamp
and the window names of `usageWindow` and `CHATGPT_WINDOWS`
(`packages/llm/src/providers/planUsage.ts`), and `replyPlanUsage` returns a
`PlanUsage` whose `planName` no producer sets. A `codexRateLimitsUsage`
beside `chatgptReplyUsage` would own both. About fifteen lines; it changes
a signature on llm's node entry, and part of the mapping is the Codex
wire's own.

## 7. Smaller, or not clearly simpler

- The eleven `brand-*` names in `ICON_NAMES`
  (`packages/texra/src/ui/wa/iconNames.ts`) repeat the keys of `MAKER_MARKS`
  (`packages/texra/src/ui/wa/makerMarks.ts`), held in step by a `satisfies`.
  The names file is the light one that code without artwork imports, as it
  is for the Font Awesome names; deriving the names would pull the paths
  into it. The resolver's two maps
  (`packages/texra/src/ui/wa/webAwesomeIcons.ts`) could be one map of
  rendered SVG, built for every icon at load instead of on demand.
- `antigravityCallCard` copies `codexCallCard`
  (`packages/texra/src/tools/agentCli/antigravity.ts`,
  `packages/texra/src/tools/agentCli/codex.ts`), and the three agent CLIs
  each build a turn's token usage their own way. One helper each in the
  shared module is about fifteen lines; the usage rules differ by provider
  (reads inside or beside the input, cache writes), so the helper takes
  most of them as arguments.
- The `section` defaults of `ModelsTab`, `AgentsTab` and `LaTeXTab`
  (`packages/texra/src/ui/settings/tabs/`) restate the first entry of
  `SETTINGS_PAGE_SECTIONS` and are always overwritten by
  `packages/texra/src/ui/settings/SettingsApp.ts`. A property with no
  default needs a definite-assignment `!`.
- `signInSubscription(providerId)` in the extension
  (`packages/extension/src/progressView/extensionHostRequests.ts`) receives
  `'chatgpt'` at both starts. Four lines.
- `RailProject.pending` (`packages/desktop/src/renderer/desktopShell.ts`)
  stores `attentionOf(view).requests` beside `view`: a one-render cache
  added for speed.
- `ConfirmCard`'s `extraActions`
  (`packages/cli/src/chat/tui/modals/ConfirmCardState.ts`) has one producer,
  the plan card, since the retry card went; its labels and its compact rule
  are the plan's own.
- `TurnParts` (`packages/harness/src/shared/session/runFacts.ts`) restates
  the content parts of llm's turn and the stored turn so one function reads
  both. A `Pick` over the union of the two would replace its fourteen
  lines; not tried, and it ties the helper to both packages' part lists.
- `AgentConfig.skills` and a follow-up message's `skills` are optional
  where their sibling lists default to `[]`
  (`2026-12-14-data-shapes-left-open.md` item 1): counted this time, about
  ten lines across four readers and five producers; the request's `skills`
  and `RunInput.activated` must stay optional, so two spellings remain
  either way.

## Seen on the way, not a data shape

The web request card always offers a note on a decline
(`packages/texra/src/ui/progress/components/BaseRequestPanel.ts`), while
the terminal offers one only where the kind declines with `reject`
(`packages/cli/src/chat/tui/modals/ConfirmCardState.ts`,
`packages/cli/src/runtime/approval/approvalPrompts.ts`): a question's Skip
takes a note on the web and none in the terminal.

## Still open from earlier notes

`2026-12-14-data-structures-left-open.md` items 1 and 2;
`2026-12-14-data-shapes-left-open.md` items 1 to 4 and its list of earlier
notes.
