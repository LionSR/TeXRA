# Unread fields the 2026-12-07 sweep verified and did not land: open items

Date: 2026-12-07
Status: proposed
Origin: the Monday 2026-12-07 core-and-architecture sweep (data
structures), whose PR removed fields nobody writes or reads from stored
rows, the SDK and llm surfaces, and the app and hosts. This note keeps what
it held back and is still open, checked against `main` at `825b3ab`; the
earlier text is in git history.

## Open

1. **Two CLI JSON fields restate another field.**
   `CliHistoryDetails.outcome` (`packages/cli/src/runtime/history.ts`)
   restates `run?.outcome`, and `DoctorReport.ok`
   (`packages/cli/src/runtime/doctor.ts`) follows from `checks`. Both are
   printed by `--output-format json`, so dropping either changes a
   documented output.
2. **`OverleafRemote.isOverleaf` is almost `host === 'git.overleaf.com'`.**
   `packages/texra/src/latex/overleafProject.ts`: the two differ only for
   `https://git.overleaf.com/project/<id>`, which today is treated as a
   self-hosted ShareLaTeX remote. Deriving the flag changes that case and
   reaches the token code, where `OverleafTokenSpec.tokenValidator` has one
   producer and one value. It needs a decision on which reading is right.

## Checked and left

- **`CliModelPickerItem.disabled`**
  (`packages/cli/src/chat/tui/forms/ModelListForm.tsx`): equals
  `disabledReason != null`, but the `Select` component's item type requires
  `disabled`.
- **`removeBestEffort`'s `recursive` option**
  (`packages/harness/src/utils/files/removeBestEffort.ts`): it guards the
  callers that remove only files.
- **`ResumeCommandOptions.outputFormat` and `.print`**
  (`packages/cli/src/runtime/resumeCommand.ts`): set together by their one
  producer, but a union deletes nothing.
- **`EditorCapabilities` and `SetupPlatformShape` members**: set together
  by today's producers, but each is a host capability gated on its own.
- **`FoundProject.name`**
  (`packages/texra/src/controllers/onboarding/agentHistoryProjects.ts`):
  derivable from `path`, but computed in the host so the renderer decides
  nothing.
- **`StoredOriginSchema`**
  (`packages/harness/src/shared/schemas/storedTurn.ts`): a loose string,
  unlike llm's `ModelOriginSchema`, so that stored turns outlive the
  adapters.
