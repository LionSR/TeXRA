# Data structures the 2026-12-14 sweep left open

Date: 2026-12-14
Status: proposed
Origin: the Monday data-structures sweep, three scans: unions switched on
in many files, flag bags that are unions, and parallel collections. Each
finding names a fact a type or one owner should state, decided once.

## Landed

- How a declined request is worded has one owner: `refusalResult`
  (`packages/harness/src/tools/approval/refusalCopy.ts`) now words the plan
  tool's and the delegation flow's refusals too, and their own switches
  over the decision are gone.
- A rejected delegation carries the person's feedback as
  `userInstruction`, as a rejected command, edit or plan does (a fix, with
  one regression test in `packages/harness/test/tools/DelegationAvailability.vitest.ts`).
- `TranscriptIndexes.active`, a stored filter of `slots`, is gone: whether
  a slot takes live text is read from the slot (`takesLiveText`,
  `packages/harness/src/shared/session/transcriptState.ts`).
- `removeRun` (`packages/harness/src/shared/session/sessionViewUpdate.ts`)
  drops the run's `unreadable` entry with its other session-level entries.
- A model attempt is a union on its case (`Attempt` in
  `packages/harness/src/shared/session/inFlight.ts`): `sent`, `accepted`
  over a sent request, or `failed`, where three nullables admitted an
  attempt neither sent nor failed and one accepted with no request. The
  observe step carries the accepted attempt, and `recordedTurn` no longer
  throws for a missing request.

## Open

### 1. `RunView`'s lifecycle as one `standing` union

`packages/harness/src/shared/session/sessionView.ts` (`RunViewSchema`,
about lines 68 to 160) states a run's lifecycle in five fields: `holder`,
`position`, `outcome`, `output` and `runStartedAt`. Rules no type states:
`holder: 'here'` implies `outcome === null`, and `outcome` and `output` are
set and cleared together. Readers rebuild the state from three of the
fields each time (`isInterrupted`, `runStatusWord`, `isLive`, `isWorking`,
`acceptsFollowUp`, and `packages/cli/src/runtime/headless/taskAttach.ts`
around line 90).

Proposed: one `standing` union (created; running or waiting, with its
holder; interrupted; ended, with its outcome and output), so each reader
switches on one case.

Size: about 34 `.holder` reads, 25 `outcome` null tests and 29 `position`
equality tests, many in the TUI and UI. `SessionViewSchema` is on the
`./schemas` entry and the service protocol, so its digest and the API
reports move. More than 600 lines, mostly in the UI and CLI. Needs the
owner's go and the UI/CLI session.

### 2. The terminal approval surface keeps four per-request collections

`packages/cli/src/chat/tui/state/approvalQueue.ts` (`ApprovalSurface.staged`
and `decided`, about lines 115 to 123; the module-level `presentedOrder`,
about line 186), `packages/cli/src/chat/tui/state/subscribeApprovals.ts`
(`announced`, about line 217) and `packages/cli/src/chat/tui/state/cliState.ts`
(about line 102): four collections keyed by request id, with three
lifetimes.

Likely bug, not reproduced: `/clear` (`packages/cli/src/chat/tui/runChatTui.tsx`,
about line 441) replaces `approvals.staged`, but the tool-edit follower
lives as long as the chat session (`packages/cli/src/chat/chatSessionController.ts`,
about lines 285 to 293, `followToolEditPreviews`) and does not stage again,
so a background child's pending `toolEdit` stays counted with no modal.
`/clear` also wipes `decided`, and `presentedOrder` outlives `/clear`,
against the rule `cliState.ts` states (about lines 63 to 69) that nothing a
conversation held outlives it.

Proposed: the narrow fix keys `staged` to the follower's lifetime (about 20
lines); the full one is one record map owned by the per-request follower
scope. For the UI and CLI session.

## Checked and left

- `IMAGE_LIMITS`: refused in `2026-11-30-data-structures-left-open.md`
  ("llm and app", item 4).
- Subscription plans: already `PLAN_*` tables keyed by route.
- Request kinds: each host renders them its own way; the union is the
  contract.
- `RunIdentity.kind`: every case has an owner that branches on it.
- `FailureFacts`: every combination of its fields is legal.
- `RunEnding` and `RunReport` `error?`: a `CANCELLED` end carries a
  failure, so the field is not implied by the outcome.
- `runRegistry` entries and answers: two maps with different lifetimes.
- `ModelVerdict` and the picker row's `availability` with an optional
  `unavailableReason` and `usageRoute`
  (`packages/harness/src/model/computeModelOptions.ts`,
  `packages/texra/src/shared/pickerOptions.ts`): a union on the kind is
  sound (every unavailable kind has a reason today), but it came out 51
  lines longer with three new `/schemas` exports, to rule out states no
  producer makes; `UNAVAILABLE_REASON_BUILDERS` keyed by the unavailable
  kinds alone would drop the optional call for a few lines.
