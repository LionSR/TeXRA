# Data shapes the 2026-12-10 audit verified and did not land

Date: 2026-12-10
Status: proposed
Origin: the 2026-12-10 scheduled data-structure audit, read on `main` at
`3dfce7f`. Its PR lists what landed. Three read-only scans covered the
harness and llm, the app, and the four hosts; they returned twenty-four
candidates, of which twelve landed and the rest are below. Each was checked
against its producers and readers and held back for the reason given.

## 1. `TurnResult.returnedModel` has no reader

`packages/llm/src/turn.ts` (`IdentitySchema`, spread into `TurnResultSchema`)
and `packages/harness/src/shared/schemas/storedTurn.ts`: four producers
(`packages/llm/src/api/assembleTurn.ts` twice,
`packages/llm/src/api/background.ts`,
`packages/cli/src/runtime/models/validationModel.ts`), no reader outside
suites and the API reports.

Held back: it is stored provenance on a turn row and on the llm entry, the
same kind of fact as the hook outcome `2026-12-07-unread-fields-left-open.md`
holds for the owner: what a trace keeps is the owner's call.

## 2. `texra auth <plan> login`'s `loginPayloadExtras` hook

`packages/cli/src/commands/_helpers/subscriptionAuthCommand.ts`: a
`Record<string, unknown>` hook with one producer
(`packages/cli/src/commands/auth.ts`, ChatGPT's `accountId`). Every
`SubscriptionAccount` already carries `accountId`, and the `status`
subcommand of the same helper prints it for every plan. Writing it in the
shared login payload deletes the hook and the options object, about ten
lines.

Held back: `texra auth grok login --output-format json` gains
`accountId: null`, an output change the owner signs off.

## 3. `missingLatexTools` returns a flag two readers regroup by hand

`packages/texra/src/shared/constants/latexToolchain.ts` returns
`{ name, interchangeable }`; the banner
(`packages/texra/src/ui/progress/components/DependencyBanner.ts`) and the
setup probe (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`,
`reportedNames`) each rebuild "every required tool alone, the image tools as
one entry". Returning groups, with the wire `MissingTool`
(`packages/harness/src/shared/session/hostSnapshot.ts`) a group of labels,
deletes both regroupings and the flag.

Held back: a wire shape and the design-harness scenes change with it
(`packages/desktop/design-harness/scenes/extension.ts`); it is new evidence
for the refusal in `2026-12-03-data-shapes-left-open.md` item 4, which kept
the flag against deriving it in the banner, not against a grouped shape.

Landed 2026-12-12: `missingLatexTools` answers one list of tools per missing
requirement, and the wire `MissingTool` is that group's `labels` with its
use; the flag and both regroupings are gone.

## 4. Smaller, each under five lines

- `LatexToolchainProbe.installed` (`packages/texra/src/latex/latexToolchain.ts`)
  is a set built from `tools` beside it; two readers.
- `Placement.openForm?: 'skills'`
  (`packages/texra/src/shared/settings/settingSurfaces.ts`): the CLI's
  config form tests it for truth and then names `'skills'` itself
  (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`).
- `SlashFormProps.onDone(result)`
  (`packages/cli/src/chat/tui/commands/slashRegistry.ts`): the result is
  read by no producer; seventeen call sites pass one.
- `UserQuestionPromptLine.kind`
  (`packages/cli/src/chat/tui/modals/UserQuestion.tsx`): `'context'` and
  `'overflow'` are told apart by no reader.
- `SubmitFollowUpOptions.hold?: 'turn'`
  (`packages/harness/src/agent/followUp/ToolUseFollowUp.ts`): a one-value
  literal used as a flag.
- `ViewParts` (`packages/extension/src/progressView/ProgressViewProvider.ts`)
  is copied field by field onto six private fields; holding the parts
  saves about ten lines and is a style choice.

## 5. Checked and refused

- `DELEGATION_APPROVAL_COPY.cliExplanation`, `PLAN_GOAL_COPY.cliNotice` and
  the account copy's `deviceCodeLabel` (`packages/texra/src/ui/copy/`): a scan
  reported them unread; the CLI's modals and account form read all three.
- `ClipboardRead`'s sentinels
  (`packages/cli/src/chat/tui/input/clipboardImage.ts`): the readers say
  what they found and `attachClipboardImage` words it once; moving the
  sentences into each platform reader spreads the wording, for about five
  lines.
- `ExecResult.success` (`packages/harness/src/utils/system/execUtils.ts`):
  derived from `end`, but read at about forty sites, each of which would
  spell `end._tag === 'Exited' && end.code === 0`. Closed.

## Still open from earlier notes

`2026-12-09-data-shapes-left-open.md` items 1 to 3;
`2026-12-07-data-shapes-left-open.md` items 1 and 4 (the `read_error`
promotion); `2026-12-06-data-shapes-left-open.md` items 1, 3 and 5;
`2026-12-05-data-shapes-left-open.md` items 2 and 3;
`2026-12-03-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 4 and 5;
`2026-11-28-data-shapes-left-open.md` item 6;
`2026-11-25-data-shapes-left-open.md` item 3; `ToolFileAttachment`'s
`bytes` beside `digest` as one `content` union
(`2026-11-18-data-shapes-left-open.md`).
