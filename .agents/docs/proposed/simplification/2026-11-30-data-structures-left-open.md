# Data structures the 2026-11-30 sweep verified and did not land

Date: 2026-11-30
Status: proposed
Origin: the 2026-11-30 Monday sweep, area "data structures", read on `main`
at `83a6f11`. Its PR lists what landed. The findings below were checked
against their producers and readers and held back, each for the reason
given.

## Harness session and rows

### 1. `RunView.worktree` names every run's directory, not a worktree

`packages/harness/src/shared/session/sessionView.ts`: since this sweep the
view reads it off the run's latest `run.config`, and registration pins every
run's `workingDirectory` to the project root when its launch named none
(`pinRunWorkingDirectory`, `packages/harness/src/agent/storage/runLifecycle.ts`).
So the field is set for every run in a project, and the progress view's
chip and tooltip (`packages/texra/src/ui/progress/components/RunTab.ts`,
`packages/texra/src/ui/progress/components/WorktreeChip.ts`) say
"Worktree: <project folder>" for runs that use no worktree. The one harness
reader (`sessionOwners.ts`, the base of a call's
edited paths) wants the directory itself.

Proposed: `RunView.workingDirectory: string | null` (the struct around one
string goes, with `WorktreeInfoSchema`), and the chip shown only for a
directory outside the project root, which the app holds.

Held back: the change is in the UI files, and whether the chip should name
any directory other than the project is the owner's call. About 30 lines.

### 2. `ToolSectionFile.from` has no producer

`packages/harness/src/shared/transcript/toolRowModel.ts`: a `fileList`
section is built only from a tool's stated card, whose schema
(`ToolCardSchema`, `toolCard.ts`) carries `path` and `note`; no section
builder sets `from`. Both renderers draw it
(`packages/texra/src/ui/progress/formatters/logFormatters/toolFormatters/toolSections.ts`,
`packages/cli/src/chat/tui/panes/toolRenderers.tsx`).

Held back: the cut is mostly in the UI files. About 8 lines.

### 3. `TranscriptRowBase.verbose` copies the view's `debug` onto every row

`packages/harness/src/shared/session/transcriptState.ts` (`open`) stamps
`verbose: d.ctx.debug` on each row, the value `SessionView.debug` already
states once; the one reader is
`packages/texra/src/ui/progress/formatters/logFormatters/messageFormatters.ts`.

Held back: the reader is a UI file, which would take the view's flag
instead. About 6 lines.

### 4. A consumed follow-up's `turn` number and drop `reason` are never read

`packages/harness/src/shared/schemas/followUp.ts`
(`FollowUpDispositionSchema`): the one reader of a `followup.consumed`
disposition (`askedBy`, `runRowReads.ts`) asks only whether its kind is
`turn` or `answered`; since this sweep the run's taken set keeps no
disposition at all. `turn.turn` and `dropped.reason` (`noop`, `ended`,
`closed`, `cancelled`) are written at six sites and read at none.

Held back: dropping them is a `followup.consumed` version, and the reason is
the store's only record of why a follow-up left unread. Decide whether that
record counts as a reader first. About 25 lines.

### 5. Checked and refused

- `run.start.provenance.from.uid` is read by no one, but it is the source
  run's incarnation, the coordinate `RunParent.uid` keeps for the same
  reason: a fork names which lifecycle of its source it copied.
- `ScriptCallPayload.callId` is `scriptCallId(scriptCallId, seq)`, checked
  by its own filter, but the dispatch reads `DispatchFacts |
  ScriptCallPayload` by one shape (`toolUseDispatch.ts`, `Call.fact`);
  without it every reader branches.
- `RunHistoryInconsistent.reason`: only `mismatched-delivery` is branched on
  (`makeRunHistory.ts`), but the suites assert the others and the error is
  on the plugin surface; folding them into the message changes no line's
  worth.
- `run.start.identity.agent` restates `run.config`'s `label`, but the
  identity is the run's documented durable authority, read before any
  config.
