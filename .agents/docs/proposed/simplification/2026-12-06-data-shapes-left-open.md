# Data shapes the 2026-12-06 audit verified and did not land

Date: 2026-12-06
Status: proposed
Origin: the 2026-12-06 scheduled data-structure audit, read on `main` at
`0f62948`. Its PR lists what landed, two of them open items of earlier
notes: `ToolFileAttachment`'s unwritten `base64Data`
(`2026-11-18-data-shapes-left-open.md` item 3, the inline half) and the Lean
severity's cast with the formatter's three guards
(`2026-11-30-evening-design-left-open.md` item 2). Three read-only scans
covered the harness and llm, the app, and the four hosts; they returned
about twenty candidates, of which eleven landed and the rest are below.
Each was checked against its producers and readers and held back for the
reason given.

## 1. A script delivery's summary is copied onto the user row and read as a flag

`UserMessagePayloadSchema.scriptSummary`
(`packages/harness/src/shared/schemas/toolCard.ts`) carries the whole
`ScriptDeliverySummarySchema` from `followUpDisplay`
(`packages/harness/src/shared/subagentFollowup.ts`) through the user-message
log payload to `TranscriptRow.scriptSummary`. The one reader
(`packages/texra/src/ui/progress/components/UserMessage.ts`) tests that it is
present; the row's text is already the formatted summary and the delivery
row keeps the typed one.

Held back: the payload is a stored `log` row's and the row type is on the
transcript entry. A flag in its place makes rows written before the change
lose their styling unless the reader accepts both keys, which is the
compatibility reader this repo does not write. Needs the `log` row's version
or the owner's word. About 15 lines in six files.

## 2. The llm `InputPart.detail` has no producer outside llm's suites

`packages/llm/src/message.ts`: an image part's `detail`, read by the
Responses codec's `RESPONSES_IMAGE_DETAIL` table, the Google Interactions
codec and the Anthropic codec's rejection. This audit removed the harness's
stored copy, which no build wrote, so no harness run can set it.

Held back: `InputPart` is the llm package's public input type, and an
embedder of llm alone may set it. About 30 lines in six files.

Landed 2026-12-07: the field is gone with the Responses table, the Google
resolution and the Anthropic rejection; Responses sends `'auto'`.

## 3. `SkillLoadIssue.name` is read by no code

`packages/harness/src/skills/skillLoader.ts`: seven producers, no field
reader. It reaches the CLI's `skills` NDJSON record whole
(`packages/cli/src/commands/skills.ts`), so dropping it changes that output.

## 4. `presentsStoreMovedAside` is a per-command flag for what the outcome decides

New evidence for item 1 of `2026-12-03-evening-design-left-open.md`:
`packages/cli/src/commands/resume.ts` does not set the flag
(`packages/cli/src/runtime/platform/initPlatform.ts`), yet a resume of a
chat run mounts the chat, which appends the notice itself
(`packages/cli/src/chat/tui/runChatTui.tsx`). With no service and a
moved-aside store, `texra resume <id>` says it on stderr and again in the
transcript. A per-command flag cannot be right for `resume`, which is
headless for a program run and a chat otherwise. Not a shape; left with
that note's proposal (one emit where the local session opens).

## 5. `DesktopLogIpcOptions` is a five-entry port with one producer

`packages/desktop/src/main/desktopLogIpc.ts`: three of the five entries
(`logFile`, `copyLog`, `following`) capture nothing of the window that
builds them (`packages/desktop/src/main/desktopWindow.ts`).

Not taken: about twelve lines and no reader branch.

## 6. Checked and refused

- `ResumeRefusal`'s `earlierBuild.cause`
  (`packages/harness/src/shared/schemas/followUp.ts`): `describeRefusal`
  ignores it, but the run listing reads it as the blocked run's cause
  (`packages/harness/src/agent/storage/runListing.ts`).
- `AgentRuntimeEmitOptions`: refused on 2026-11-30, re-read; unchanged.
- `DESKTOP_MAIN_COMMANDS`
  (`packages/desktop/src/shared/desktopCommandSurface.ts`) repeats the keys
  of the one table that implements them
  (`packages/desktop/src/main/desktopShellIpc.ts`), but routes built from
  `Object.keys` lose the id type, so the cast it needs costs what the list
  does.
- `ModelsTabSurface.label` and `.description`
  (`packages/texra/src/shared/settings/settingSurfaces.ts`): one row of nine
  sets them, but moving the copy to the row's own title changes what
  `/config` shows for it.
- `ApplyLatexSettings`
  (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`): "reset
  all" has no producer, but a union states it and deletes nothing.
- `FileFilterConfig`'s two empty lists and `MarkdownProcessorConfig`'s two
  optionals set together: each comes out at an equal line count.

## Still open from earlier notes

`2026-12-05-data-shapes-left-open.md` items 1 to 3;
`2026-12-04-data-shapes-left-open.md` items 1 and 3;
`2026-12-03-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-shapes-left-open.md` items 1 and 2;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 3 to 5;
`2026-11-28-data-shapes-left-open.md` item 6 with `WorkbenchTab` as a union
on `kind` (`2026-11-20-data-shapes-left-open.md`);
`2026-11-25-data-shapes-left-open.md` item 3; `ExecResult.success`;
`ToolFileAttachment`'s `bytes` beside `digest` as one `content` union
(`2026-11-18-data-shapes-left-open.md`).
