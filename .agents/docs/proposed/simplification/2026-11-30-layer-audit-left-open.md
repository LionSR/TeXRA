# Logic in the wrong layer: what the 2026-11-30 audit left open

Date: 2026-11-30
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`83a6f11`. It started from the open items of
`2026-11-29-layer-audit-left-open.md`, then ran three read-only sweeps: the
three hosts, the app's views with the terminal's, and the harness with the
model package. No PR was open.

The PR that adds this note lands nine findings under one rule: a view or a
host reads a fact from the layer that decides it, and a decision sits beside
the code that makes it.

- **Row model.** `ToolRowModel.kind` and `isEdit` say what a call's tool
  name selects; the web card, the turn layout and the terminal card each
  classified the name. The web card opened an edit by the exact display
  kind, so a delegated agent's `multiedit` stayed in view and opened
  collapsed. A withheld output's reason says who paints it:
  `rendered-by-sections` when the sections hold the text and
  `replaced-by-diff` for an applied edit. The terminal's full transcript
  tested for an MCP name or `agent` and so printed a program's, a task's and
  a script's result a second time.
- **Harness schema.** `offeredGrant(request, run)` offers no grant on a run
  that takes none. The web panel added that test itself; the terminal's
  modal did not, so `a` on a run no process holds was sent and rejected.
- **Harness runtime.** `decideApproval` and its deny reasons left the wire
  module `shared/approvalPolicy.ts` for `agent/runtime/requests.ts`, its one
  caller. The `task` tool's description named the product.
- **llm.** `PROTOCOL_API_NAMES` is beside `TurnProtocolSchema`; the harness
  kept a vendor-name table to word one settings description.
- **App controller.** `signOutReport` words a sign-out for the settings
  view, `texra auth … logout` and `/logout`, beside `announceSignIn`.
- **Views.** A chat delegation's media is listed on the web card as in the
  terminal (`getProposalFileGroups` decides the groups). The composer no
  longer tests `takesFollowUps` and `isUnreadable` behind a mount that
  already called `acceptsFollowUp`, and "reply to parent" reads that rule.
  The extension's no-folder view reads two button labels from the copy.

What follows is left open, in the order worth taking.

## 1. A decision first

- **A failed edit's diff.** The terminal paints none
  (`patchGroupsFromSections`, `packages/cli/src/chat/tui/panes/toolRenderers.tsx`);
  the web card paints it above the error and opens the card. The row model
  can drop the diff sections of a failed edit once one behavior is chosen.
- **A run row's status with a waiting descendant.** `rowStatus`
  (`packages/texra/src/ui/progress/components/RunTab.ts`) puts "waiting on
  you" above every status when `run.approval` is not `none`;
  `runStatusKey` (`packages/texra/src/shared/session/runStatusKey.ts`) puts
  `interrupted` above an own request and ignores a descendant's, and the
  terminal's list reads that plus the requests on the run itself. An
  interrupted parent with a waiting child reads differently per surface.
- **The terminal sends a typed message to the root only when it is held or
  was cancelled** (`packages/cli/src/chat/chatSessionController.ts`); the
  GUI sends a follow-up wherever `acceptsFollowUp` holds, so a failed root
  with saved steps continues there and starts a new run in the terminal.
  The terminal's comment says this is intended.
- **A child's delivery is worded when the run consumes it.**
  `logFollowUps` (`packages/harness/src/agent/runtime/FollowUps.ts`) stores
  `followUpDisplay` text (a preview cap, glyphs, "open the subagent
  transcript") in the user row, where the queued view renders the same
  function live. Carrying the typed delivery in the row and wording it in
  the projection is a payload change.
- **Plugin trust review is prose built in `common/plugins/pluginTrust.ts`**
  (`reviewLines`), read by the model, the settings view and the CLI. No
  surface gets the facts (servers, programs, hooks, native entry).
- **Which children a run lists.** The web tree drops `process` children
  (`RunTabs.ts`), the terminal's list keeps them (`cliState.ts`); the
  terminal has no background panel, so this may be intended.
- Section 1 of the 2026-11-29 note is unchanged: which section repeats the
  header, showing a file in two hosts, the terminal's per-chat approval
  policy.

## 2. Free

- **`inheritedGrants`, `grantSource` and `withUnborn`**
  (`packages/harness/src/shared/approvalBypassKind.ts`) are each read by one
  module of `agent/runtime/`. They use the file's private `ancestry` and
  `policyLimit`, so moving them needs those two exported or the grant walk
  split first.
  Landed 2026-12-01: `runPolicy`, `policyLimit` and `inheritedGrants` are
  in `agent/runtime/runApprovalQueue.ts`, and the shared module exports
  `ancestry`. `withUnborn` and `grantSource` stay: each builds a grant
  source entry and so spells the parent edge, which the fact-spread check
  holds to the files that already decide it.
- **"Can this script call be stopped" and what its row opens** are derived
  in `packages/texra/src/ui/progress/components/ScriptStage.ts` and
  `packages/cli/src/chat/tui/panes/ScriptStagePopup.tsx`; `ScriptCallView`
  already carries `talkable` and `askingRunId`. Same behavior today.
  Landed 2026-12-01: `ScriptCallView.stoppable` says a running call's child
  takes Stop, and both hosts read it; the row's target was already
  `askingRunId`, else the child.
- **`RunHeader.ts` tests `resolveBypass` per kind** where the terminal reads
  `runBypasses`, and shows grants only on a run that takes one.
  Landed 2026-12-01: the header reads `runBypasses` and hands the record to
  `renderRunGrantChips`; where each surface shows grants is unchanged.
- **`StageList.ts` folds a turn by `position === 'running'`** beside its own
  `isWorking` read; they differ for an interrupted run.
- **The desktop builds "(waiting on you)" twice**
  (`packages/desktop/src/renderer/main.ts`,
  `packages/desktop/src/renderer/desktopShell.ts`).
  Landed 2026-12-02: both buttons are `revealButton` (since 2026-11-30),
  whose badge now takes the waiting status's tone from `runStatusLook`.
- **The extension tests for LaTeX files with a `**/*.tex` glob**
  (`packages/extension/src/frontend/setup.ts`), a new site for item 8 of
  the 2026-11-29 responsibility note.
- **`listTasks`' `live`** (`packages/texra/src/controllers/server/taskList.ts`)
  is `holder === 'here'`, a third reading beside the two the 2026-11-28
  note lists.
- **`TOOL_RESULT_METADATA_FIELDS`** (`packages/harness/src/shared/toolUse.ts`)
  lists `diagnostics`, which `ToolResultSchema` no longer has; two comments
  still describe it. Unverified whether a live output can carry the key.
  Checked 2026-12-01: an agent-CLI child's `tool.end` output can (its
  `ToolCardEndSchema` output is any JSON), so dropping the key is a display
  decision; moved to `2026-12-01-layers-left-open.md`.
- **The walkthrough in `packages/extension/package.json`** says "Clone from
  Overleaf" and "Download from arXiv" where the copy says "Import".

## Checked and left alone

- **`codingPlanForUsageSetting`**
  (`packages/texra/src/model/codingPlanSubscriptions.ts`) derives "this
  setting changes a plan's usage" from the plan's provider and its region
  row. A placement flag would restate what that lookup computes.
- **The desktop rail's seen-set** (`packages/desktop/src/renderer/projectRail.ts`)
  tracks requests that are off screen, which `attentionOf(...).arrived`
  does not know.
- **`approvalPolicyEnv` in `utils/system/envFlags.ts`**: the child
  environment has one owner by an earlier refusal
  (`RT-child-environment-one-owner`).
