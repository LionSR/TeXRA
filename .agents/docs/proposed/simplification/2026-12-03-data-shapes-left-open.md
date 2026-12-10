# Data shapes the 2026-12-03 audit verified and did not land

Date: 2026-12-03
Status: proposed
Origin: the 2026-12-03 scheduled data-structure audit, read on `main` at
`7c2a341`. Its PR lists what landed, three of them open items of earlier
notes: the setting write's `'ignored'` result
(`2026-11-30-data-shapes-left-open.md` item 4), `RunView.worktree`
(`2026-11-30-data-structures-left-open.md` item 1) and the
`SkillSourceOptions` bag (`2026-11-28-data-shapes-left-open.md` item 2).
Two read-only scans covered the app, llm and the four hosts; they
returned seven candidates, of which four landed (the export metadata, the
loop label, the negated completion flag and the chat controller's `served`)
and three are refused below. With the three open items that makes seven
landed. The findings below were checked against their producers and readers
and held back, each for the reason given.

## 1. The run chip still says "Worktree" for the project folder

`RunView.workingDirectory` is now the string its producer writes, but
registration sets it for every run (`pinRunWorkingDirectory`,
`packages/harness/src/agent/storage/runLifecycle.ts`), so the chip and the
tooltip (`packages/texra/src/ui/progress/components/RunTab.ts`,
`packages/texra/src/ui/progress/components/WorktreeChip.ts`) name the
project folder for a run that uses no worktree.

Held back: showing the chip only for a directory outside the project root
needs the root in the run tab, and whether the chip should name any
directory other than the project is the owner's call.

Landed 2026-12-10: registration no longer stores the project folder for a
run that names no directory, so `RunView.workingDirectory` is null for it
and the chip shows only for a run that named one.

## 2. `TranscriptRowBase.verbose` copies the view's `debug` onto every row

`packages/harness/src/shared/session/transcriptState.ts` (`open`); the one
reader is `formatDefaultLogMessageTemplate`
(`packages/texra/src/ui/progress/formatters/logFormatters/messageFormatters.ts`).

Held back, re-read: the row painters
(`packages/texra/src/ui/progress/formatters/index.ts`) take a row and the
host's tools, so reading the view's flag adds a parameter to the table and
its ten painters to delete one field. The field also records the flag as it
stood when the row was written; the view's flag would repaint old rows when
it changes. Not the same behavior, and more lines than it removes.

## 3. `RunChatInit` is one choice in three optional fields

`packages/cli/src/chat/tui/runChatTui.tsx`: `setup`, `modelOverride` and
`initialResume`, of which each producer (`packages/cli/src/commands/setup.ts`,
`packages/cli/src/commands/chat.ts`, `packages/cli/src/commands/resumeRun.ts`)
sets exactly one.

Not taken: a union on `kind` states the rule in the type and deletes no
reader branch; the line count comes out even.

## 4. Checked and refused

- `MissingTool.interchangeable`
  (`packages/texra/src/shared/session/hostSnapshot.ts`): the schema's comment
  says the wire carries the choose-one fact so that no renderer decodes it
  from an id. Deriving it in the banner reverses that.
- `InstallCommand.packageManager`
  (`2026-11-30-data-structures-left-open.md`, llm and app item 3): already
  gone; the LaTeX tab reads `PLATFORM_PACKAGE_MANAGER`.
- `ToolSectionFile.from` (the same note, item 2): already gone.
- `ModelSelectionItem`
  (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`) copies
  five fields of a `ModelOptionData` and adds four of its own; carrying the
  option whole sends the picker's unread fields to the settings view for no
  fewer lines.
- `CommandPaletteEntry`
  (`packages/desktop/src/renderer/desktopCommandPalette.ts`) is built field
  by field from a palette entry to rename one field; a rest spread saves
  three lines and hides which fields the palette reads.
- `AgentWorkspaceOptions.additionalDirectories`
  (`packages/texra/src/tools/agentCli/agentWorkspaceOptions.ts`) is one
  directory or absent, but Codex takes the object as its SDK's
  `additionalDirectories`, so a single string adds a mapping.
- `RunRows.grants` (`2026-11-23-data-shapes-left-open.md` item 4): re-read;
  `SessionLog.facts` already answers null for a run with no start
  (`packages/harness/src/controllers/session/databaseLayer.ts`), but the
  session view's own `RunRows` has no such guard, so the grouping is still
  unproven.

## Still open from earlier notes

`2026-11-30-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 2 to 5;
`2026-11-28-data-shapes-left-open.md` item 6 with `WorkbenchTab` as a union
on `kind` (`2026-11-20-data-shapes-left-open.md`);
`2026-11-25-data-shapes-left-open.md` items 1 and 3; `ExecResult.success`;
`ToolFileAttachment`'s three payload fields
(`2026-11-18-data-shapes-left-open.md`).
