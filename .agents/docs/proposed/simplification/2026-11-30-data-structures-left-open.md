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

Landed 2026-12-03, the shape only: `RunView.workingDirectory`, with
`WorktreeInfoSchema` gone. The chip still shows for every run
(`2026-12-03-data-shapes-left-open.md` item 1).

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

## llm and app

### 1. A coding plan's `exclusiveCredential` restates the provider manifest

`packages/texra/src/shared/model/codingPlans.ts`: `exclusiveCredential` is
`true` for Kimi Code and `false` for the GLM Coding Plan, which is exactly
whether the plan's `apiProvider` is a `plan-key` entry of the provider
manifest (`kimiCode`, a key of its own) or a `backend` (`glm`, the key an API
route also takes) in `packages/llm/src/providers/providerPlugins.ts`. Readers:
`packages/cli/src/chat/tui/apiStatus.ts`,
`packages/cli/src/chat/tui/forms/ProviderApiKeyForm.tsx`,
`packages/cli/src/chat/tui/commands/handlers/modelAccessCommands.ts`.

Proposed: read the manifest's kind (an llm export saying whether a provider
id is a plan's own key) and delete the column.

Held back: coding plans and credentials were outside this sweep's charter,
and the read needs a new llm export, which is a public-surface decision.
Landed by the 2026-11-30 evening sweep with no new export: the row builder
reads `BACKEND_PROTOCOLS`, which the llm entry already exports.

### 2. `invalidatesModelOptions` on the two coding-plan rows is read past the write that takes them

`packages/texra/src/shared/settings/settingSurfaces.ts` sets the flag on
`KIMI_CODE_PREFER_SETTING` and `GLM_CODING_PLAN_SETTING` (and on the ChatGPT
context window). `applyStateSettingUpdate`
(`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`) sends
both coding-plan rows to `setCodingPlanPreference`, which announces
`modelAccessChanged` itself, so the flag's announcement there never runs for
them; only the settings view's `credentialsChanged` repaint
(`packages/texra/src/controllers/settingsView/settingsViewBody.ts`) reads it, and that is derivable from the coding-plan
catalog (the `preference` rows of `CODING_PLAN_SUBSCRIPTIONS`).

Held back: deciding whether the repaint belongs to the row or to the plan
changes what the settings view repaints after a write, which needs the
settings view run, and the region toggles (which also move endpoints) carry
no flag, so the column's meaning should be settled first.

### 3. Shapes a UI file reads, derivable where they are produced

Each is a field the producer derives from a fact the reader could derive
too, held back because the reader is a webview or renderer component this
sweep did not edit:

- `MissingTool.interchangeable`
  (`packages/texra/src/shared/session/hostSnapshot.ts`) is
  `IMAGE_LATEX_TOOLS.includes(name)`; read by
  `packages/texra/src/ui/progress/components/DependencyBanner.ts`. The wire
  carries a label, not the name, so the derivation would need the name sent.
- `InstallCommand.packageManager`
  (`packages/texra/src/shared/constants/latexToolchain.ts`) is
  `PLATFORM_PACKAGE_MANAGER[platform]`; read by
  `packages/texra/src/ui/settings/tabs/LaTeXTab.ts` and
  `packages/extension/src/commands/git/gitCommands.ts`, neither of which
  holds the platform the advice was rendered for.

### 4. Checked and refused

- `IMAGE_LIMITS` (`packages/llm/src/protocol.ts`): three identical rows, a
  column constant across rows on its face, but the table per protocol is the
  landed design of #15122 (item 2 of `2026-11-19-layer-audit-left-open.md`),
  waiting for each protocol's own numbers; collapsing it reverses a ruling.
- `ServiceUnavailable.failure.kind`
  (`packages/texra/src/controllers/server/client.ts`): every case is
  branched on (`client.ts`, `packages/cli/src/runtime/platform/cliService.ts`).
- `TerminalRunFailed.reason` (`packages/texra/src/hosts/uiHosts.ts`): the
  send-to-terminal tool words its advice by it.
- `AgentCliProvider` (`packages/texra/src/tools/agentCli/agentCliShared.ts`):
  its two rows differ in every column.
- `LATEX_DEPENDENCIES.installs`: not the first or last tool of each `needs`
  group (the compiler installs `pdflatex` behind `latexmk`, the image tools
  `gm` beside `magick`), so it is a column of its own.
