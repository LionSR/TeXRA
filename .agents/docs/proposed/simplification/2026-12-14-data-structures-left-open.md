# Data structures the Monday sweep verified and did not land: open items

Date: 2026-12-14
Status: proposed
Origin: the Monday data-structures sweep, which scans for unions switched
on in many files, flag bags that are unions, parallel collections, and
columns constant or derivable across their rows. Each finding names a fact
a type or one owner should state, decided once. This note covers the sweeps
of 2026-11-30 and 2026-12-14 and replaces their two notes, whose text is in
git history. Every item was checked against `main` at `825b3ab`.

## Open

1. **The terminal approval surface keeps four per-request collections with
   three lifetimes.** `packages/cli/src/chat/tui/state/approvalQueue.ts`
   (`ApprovalSurface.staged` and `decided`, and the module-level
   `presentedOrder`), `packages/cli/src/chat/tui/state/subscribeApprovals.ts`
   (`announced`) and `packages/cli/src/chat/tui/state/cliState.ts`: four
   collections keyed by request id. Likely bug, not reproduced: `/clear`
   (`packages/cli/src/chat/tui/runChatTui.tsx`) replaces `approvals.staged`,
   but the tool-edit follower (`followToolEditPreviews`) lives as long as
   the chat session and does not stage again, so a background child's
   pending `toolEdit` stays counted with no modal. `/clear` also wipes
   `decided`, and `presentedOrder` outlives `/clear`, against the rule
   `cliState.ts` states that nothing a conversation held outlives it. The
   narrow fix keys `staged` to the follower's lifetime (about 20 lines); the
   full one is one record map owned by the per-request follower scope. For
   a session that works on the UI and CLI.
2. **`invalidatesModelOptions` on the two coding-plan rows is read after
   the write that already announces the change.**
   `packages/texra/src/shared/settings/settingSurfaces.ts` sets the flag on
   `KIMI_CODE_PREFER_SETTING` and `GLM_CODING_PLAN_SETTING` (and on the
   ChatGPT context window). `applyStateSettingUpdate`
   (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`)
   sends both coding-plan rows to `setCodingPlanPreference`, which announces
   `modelAccessChanged` itself, so the flag's announcement there never runs
   for them; only the settings view's `credentialsChanged` repaint
   (`packages/texra/src/controllers/settingsView/settingsViewBody.ts`) reads
   it, and that is derivable from the coding-plan catalog (the `preference`
   rows of `CODING_PLAN_SUBSCRIPTIONS`). Deciding whether the repaint
   belongs to the row or to the plan changes what the settings view
   repaints after a write, which needs the settings view run; the region
   toggles, which also move endpoints, carry no flag, so the column's
   meaning should be decided first.
3. **`RunView` states a run's lifecycle in five fields.** `RunViewSchema`
   (`packages/harness/src/shared/session/sessionView.ts`): `holder`,
   `position`, `outcome`, `output` and `runStartedAt`. Rules no type
   states: `holder: 'here'` implies `outcome === null`, and `outcome` and
   `output` are set and cleared together. Readers rebuild the state from
   three of the fields each time (`isInterrupted`, `runStatusWord`,
   `isLive`, `isWorking`, `acceptsFollowUp`, and
   `packages/cli/src/runtime/headless/taskAttach.ts`). Proposed: one
   `standing` union (created; running or waiting, with its holder;
   interrupted; ended, with its outcome and output), so each reader
   switches on one case. Size when counted: about 34 `.holder` reads, 25
   `outcome` null tests and 29 `position` equality tests, many in the TUI
   and UI. `SessionViewSchema` is on the `./schemas` entry and the service
   protocol, so its digest and the API reports move. More than 600 lines,
   mostly in the UI and CLI. Needs the owner's go and a session that works
   on the UI and CLI.

## Checked and left

- **`IMAGE_LIMITS`** (`packages/llm/src/protocol.ts`): three identical
  rows, but the table per protocol is the landed design of #15122, waiting
  for each protocol's own numbers; collapsing it reverses that decision.
- **Subscription plans**: already `PLAN_*` tables keyed by route.
- **Request kinds**: each host renders them its own way; the union is the
  contract.
- **`RunIdentity.kind`**: every case has an owner that branches on it.
- **`RunEnding` and `RunReport` `error?`**: a `CANCELLED` end carries a
  failure, so the field is not implied by the outcome.
- **`runRegistry` entries and answers**
  (`packages/harness/src/agent/runtime/runRegistry.ts`): two maps with
  different lifetimes.
- **`ModelVerdict` and the picker row's `availability` with an optional
  `unavailableReason` and `usageRoute`**
  (`packages/harness/src/model/computeModelOptions.ts`,
  `packages/texra/src/shared/pickerOptions.ts`): a union on the kind is
  sound (every unavailable kind has a reason today), but it came out 51
  lines longer with three new `/schemas` exports, to rule out states no
  producer makes. `UNAVAILABLE_REASON_BUILDERS` keyed by the unavailable
  kinds alone would drop the optional call for a few lines.
